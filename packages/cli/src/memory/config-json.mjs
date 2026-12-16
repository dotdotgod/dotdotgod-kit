import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';

const MAX_CONFIG_BYTES = 256 * 1024;

export function readConfigJson(path) {
  let entry;
  try { entry = lstatSync(path); }
  catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw new Error('Cannot inspect config file.');
  }
  if (!entry.isFile()) throw new Error('Config must be a regular file, not a symlink or special file.');
  let fd;
  try { fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
  catch { throw new Error('Cannot open config file without following symlinks.'); }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error('Config must be a regular file.');
    if (stat.size > MAX_CONFIG_BYTES) throw new Error('Config exceeds 256 KiB.');
    // Read at most one byte beyond the limit even if the file grows after fstat.
    const bytes = Buffer.alloc(MAX_CONFIG_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length > MAX_CONFIG_BYTES) throw new Error('Config exceeds 256 KiB.');
    try { return JSON.parse(bytes.toString('utf8', 0, length)); }
    catch { throw new Error('Invalid JSON in config file.'); }
  } finally { closeSync(fd); }
}
