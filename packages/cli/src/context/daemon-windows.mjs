import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { join, resolve } from 'node:path';
import { connect } from 'node:tls';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const tls = { minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2', ciphers: 'DHE-PSK-AES128-GCM-SHA256' };
const identity = 'dotdotgod-control-v1';
const validKey = key => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key);
export const unavailable = () => Object.assign(new Error('Shared MCP unavailable'), { code: 'DDG_UNAVAILABLE' });

const checkAcl = String.raw`
$ErrorActionPreference = 'Stop'
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
# SYSTEM, Administrators and TrustedInstaller can already override local ACLs.
$trusted = @($sid.Value, 'S-1-5-18', 'S-1-5-32-544', 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
$dir = $env:DDG_RUNTIME_DIR
$file = $env:DDG_RUNTIME_FILE
if ([IO.DriveInfo]::new([IO.Path]::GetPathRoot($dir)).DriveType -ne 'Fixed') { throw 'Non-local runtime volume' }
function Get-Descriptor($path, $directory) {
  $attributes = [IO.File]::GetAttributes($path)
  if (($attributes -band [IO.FileAttributes]::ReparsePoint) -or
      ([bool]($attributes -band [IO.FileAttributes]::Directory) -ne $directory)) { throw 'Unexpected runtime path type' }
  $acl = if ($directory) { [IO.Directory]::GetAccessControl($path) } else { [IO.File]::GetAccessControl($path) }
  [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
}
function Assert-Private($descriptor, $directory) {
  $rules = $descriptor.DiscretionaryAcl
  # The default owner of a file created by an elevated process can be Administrators.
  $owner = $descriptor.Owner.Value
  if (($owner -ne $sid.Value -and ($directory -or $owner -ne 'S-1-5-32-544')) -or
      $null -eq $rules -or $rules.Count -ne 1) { throw 'Unexpected runtime ACL' }
  $rule = $rules[0]
  if ($rule.AceType -ne 'AccessAllowed' -or $rule.SecurityIdentifier.Value -ne $sid.Value -or
      $rule.AccessMask -ne 0x1f01ff -or ($directory -and
        (($rule.AceFlags -ne 'ObjectInherit, ContainerInherit') -or
         -not ($descriptor.ControlFlags -band [Security.AccessControl.ControlFlags]::DiscretionaryAclProtected))) -or
      (-not $directory -and ($rule.AceFlags -band [Security.AccessControl.AceFlags]::InheritOnly))) { throw 'Unexpected runtime ACL' }
}
# Disallow untrusted owners and rights that can replace, redirect or take over an existing path.
$mutationRights = 0x500d0152
$ancestors = [Collections.Generic.Stack[string]]::new()
for ($parent = [IO.Directory]::GetParent($dir); $null -ne $parent; $parent = $parent.Parent) { $ancestors.Push($parent.FullName) }
foreach ($path in $ancestors) {
  $descriptor = Get-Descriptor $path $true
  if ($descriptor.Owner.Value -notin $trusted -or $null -eq $descriptor.DiscretionaryAcl) { throw 'Untrusted runtime ancestor' }
  foreach ($ace in $descriptor.DiscretionaryAcl) {
    if ($ace.AceFlags -band [Security.AccessControl.AceFlags]::InheritOnly) { continue }
    if ($ace.AceType -eq 'AccessDenied') { continue }
    if ($ace.AceType -ne 'AccessAllowed' -or
        ($ace.SecurityIdentifier.Value -notin $trusted -and ($ace.AccessMask -band $mutationRights))) { throw 'Writable runtime ancestor' }
  }
}
if ($env:DDG_RUNTIME_CREATE -eq '1' -and -not [IO.Directory]::Exists($dir)) {
  $security = [Security.AccessControl.DirectorySecurity]::new()
  $security.SetOwner($sid)
  $security.SetAccessRuleProtection($true, $false)
  $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ObjectInherit, ContainerInherit', 'None', 'Allow'))
  [void][IO.Directory]::CreateDirectory($dir, $security)
}
Assert-Private (Get-Descriptor $dir $true) $true
if ($file) {
  try { Assert-Private (Get-Descriptor $file $false) $false }
  catch [IO.FileNotFoundException] { exit 2 }
}
`;
const encodedCheck = Buffer.from(checkAcl, 'utf16le').toString('base64');

export function windowsDirectory() {
  const profile = process.env.USERPROFILE;
  if (!profile || !/^[a-z]:\\/i.test(profile) || /[:*?"<>|/]|[. ](?:\\|$)/.test(profile.slice(2))) throw unavailable();
  return join(resolve(profile), '.dotdotgod-daemon-win');
}

export async function verifyWindowsAcl(dir, { create = false, file } = {}) {
  const SystemRoot = process.env.SystemRoot;
  if (!SystemRoot || !/^[a-z]:\\/i.test(SystemRoot)) throw unavailable();
  try {
    await exec(join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodedCheck], {
        cwd: join(SystemRoot, 'System32'), windowsHide: true, timeout: 5000,
        env: { SystemRoot, DDG_RUNTIME_DIR: dir, DDG_RUNTIME_CREATE: create ? '1' : '0', DDG_RUNTIME_FILE: file ?? '' },
      });
    return true;
  } catch (error) {
    if (file && error.code === 2) return false;
    throw unavailable();
  }
}

export async function windowsEndpoint(dir, path) {
  try {
    if (!lstatSync(path, { throwIfNoEntry: false }) || !(await verifyWindowsAcl(dir, { file: path }))) {
      throw Object.assign(new Error('Shared MCP endpoint absent'), { code: 'ENOENT' });
    }
    const info = lstatSync(path);
    if (!info.isFile() || info.nlink !== 1 || info.size > 256) throw unavailable();
    const { port, key } = JSON.parse(readFileSync(path, 'utf8'));
    if (!Number.isInteger(port) || port < 1 || port > 65535 || !validKey(key)) throw unavailable();
    return { port, key };
  } catch (error) {
    if (error.code === 'ENOENT') throw error;
    throw unavailable();
  }
}

export async function windowsSocket({ port, key }, signal) {
  // Only this PSK suite is offered, so a completed handshake authenticates both peers.
  let socket;
  try {
    signal.throwIfAborted();
    socket = connect({ ...tls, port, host: '127.0.0.1', signal, rejectUnauthorized: false,
      pskCallback: () => ({ psk: Buffer.from(key, 'hex'), identity }) });
    await once(socket, 'secureConnect', { signal });
    if (socket.getCipher()?.name !== tls.ciphers) throw unavailable();
    return socket;
  } catch (error) {
    socket?.destroy();
    if (error.code === 'ECONNREFUSED') throw error;
    throw unavailable();
  }
}

export function windowsListener(handler) {
  const key = randomBytes(32);
  const control = createServer({ ...tls, dhparam: 'auto', handshakeTimeout: 5000,
    pskCallback: (_, client) => client === identity ? key : null }, handler);
  return { control, key };
}

export async function publishWindowsEndpoint(dir, path, port, key) {
  // Never write even the ephemeral transport key until the inherited ACL is verified.
  const temp = `${path}.${randomBytes(16).toString('hex')}`;
  writeFileSync(temp, '', { flag: 'wx' });
  try {
    if (!(await verifyWindowsAcl(dir, { file: temp }))) throw unavailable();
    writeFileSync(temp, JSON.stringify({ port, key: key.toString('hex') }));
    renameSync(temp, path);
  } finally { rmSync(temp, { force: true }); }
}
