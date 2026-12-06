# Parse JSON before extracting routes or rebasing the packaged template.
# Nodes are numbered in source order; child/sibling links preserve object and array shape.
function fail() { exit 2 }
function ws() { while (substr(text, p, 1) ~ /[ \t\r\n]/) p++ }
function hex4(raw,    i,k,n) {
    if (length(raw) != 4) fail()
    for (i = 1; i <= 4; i++) {
        k = index("0123456789abcdef", tolower(substr(raw, i, 1)))
        if (!k) fail()
        n = n * 16 + k - 1
    }
    return n
}
function utf8(n) {
    if (n < 128) return sprintf("%c", n)
    if (n < 2048) return sprintf("%c%c", 192+int(n/64), 128+n%64)
    if (n < 65536) return sprintf("%c%c%c", 224+int(n/4096), 128+int(n/64)%64, 128+n%64)
    return sprintf("%c%c%c%c", 240+int(n/262144), 128+int(n/4096)%64, 128+int(n/64)%64, 128+n%64)
}
function string(    c,s,n,lo) {
    p++
    for (; p <= length(text); p++) {
        c = substr(text, p, 1)
        if (c == "\"") { p++; return s }
        if (c ~ /[[:cntrl:]]/) fail()
        if (c == "\\") {
            c = substr(text, ++p, 1)
            if (c == "u") {
                n = hex4(substr(text, p+1, 4)); p += 4
                if (n >= 55296 && n <= 56319) {
                    if (substr(text, p+1, 2) != "\\u") fail()
                    lo = hex4(substr(text, p+3, 4)); p += 6
                    if (lo < 56320 || lo > 57343) fail()
                    n = 65536 + (n-55296)*1024 + lo-56320
                } else if (n >= 56320 && n <= 57343) fail()
                c = n == 0 ? "\034" : utf8(n)
            } else if (c == "n") c = "\n"
            else if (c == "r") c = "\r"
            else if (c == "t") c = "\t"
            else if (c == "b") c = "\b"
            else if (c == "f") c = "\f"
            else if (c != "\"" && c != "/" && c != "\\") fail()
        }
        s = s c
    }
    fail()
}
function parse(depth,    id,c,end,k,prev,n,rest) {
    if (depth > 128) fail()
    ws(); id = ++nodes; start[id] = p
    c = kind[id] = substr(text, p, 1)
    if (c == "\"") value[id] = string()
    else if (c == "{" || c == "[") {
        end = c == "{" ? "}" : "]"
        p++; ws()
        if (substr(text, p, 1) != end) {
            while (1) {
                if (c == "{") {
                    if (substr(text, p, 1) != "\"") fail()
                    k = string(); ws()
                    if (substr(text, p++, 1) != ":" || ((id SUBSEP k) in member)) fail()
                }
                n = parse(depth+1)
                if (c == "{") member[id,k] = n
                if (prev) sibling[prev] = n; else child[id] = n
                prev = n; ws()
                if (substr(text, p, 1) == end) break
                if (substr(text, p++, 1) != ",") fail()
                ws()
            }
        }
        p++
    } else {
        rest = substr(text, p)
        if (!match(rest, /^(true|false|null|-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?)/)) fail()
        p += RLENGTH
    }
    stop[id] = p
    return id
}
function field(id, key) { return member[id,key] + 0 }
function quote(s,    i,c,out) {
    for (i = 1; i <= length(s); i++) {
        c = substr(s, i, 1)
        if (c == "\\" || c == "\"") out = out "\\"
        out = out c
    }
    return "\"" out "\""
}
function replace(id,s) { patch[start[id]] = s; resume[start[id]] = stop[id] }
function rebase(array,    i,s) {
    for (i = child[array]; i; i = sibling[i]) {
        s = value[i]
        if (s ~ /^docs\//) replace(i, quote(prefix substr(s, 6)))
    }
}
function route(i,    raw) {
    if (kind[i] != "\"") fail()
    raw = value[i]
    # Do not let decoded newlines or NULs enter the shell's line protocol.
    if (!length(raw) || raw ~ /[[:cntrl:]]/) fail()
    return raw
}
function emit_routes(areas,    i,role,paths,j,bodies,type) {
    for (i = child[areas]; i; i = sibling[i]) {
        if (kind[i] != "{") fail()
        if (value[field(i,"role")] == "historical-memory-body") bodies = 1
    }
    for (i = child[areas]; i; i = sibling[i]) {
        role = value[field(i,"role")]
        if (role == "active-task-intent") type = "p"
        else if (role == "historical-memory-body") type = "a"
        else if (!bodies && role == "historical-memory-map") type = "m"
        else continue
        paths = field(i,"paths")
        if (kind[paths] != "[" || !child[paths]) fail()
        for (j = child[paths]; j; j = sibling[j]) print type " " route(j)
    }
}
{ text = text $0 "\n" }
END {
    p = 1; id = parse(0); ws()
    if (p <= length(text) || kind[id] != "{") fail()
    doc = field(id,"documentation"); root = field(doc,"root")
    mem = field(id,"memory"); areas = field(mem,"areas")
    if (mode == "routes") {
        if ((doc && kind[doc] != "{") || (mem && kind[mem] != "{") || (areas && kind[areas] != "[")) fail()
        print "r " (root ? route(root) : "docs")
        emit_routes(areas)
        exit
    }
    target = ENVIRON["DOCUMENTATION_ROOT"]
    if (target == "docs") { printf "%s", text; exit }
    prefix = (target == "." ? "" : target "/")
    replace(root, quote(target))
    for (i = child[areas]; i; i = sibling[i]) {
        area = value[field(i,"id")]; paths = field(i,"paths")
        if (target == "." && area == "docs-index") {
            # This bundled index is always followed by another area.
            if (!sibling[i]) fail()
            patch[start[i]] = ""; resume[start[i]] = start[sibling[i]]
        } else if (target == "." && area == "docs") replace(child[paths], "\"**/*.md\"")
        else rebase(paths)
        rebase(field(i,"excludePaths"))
    }
    rebase(field(field(id,"traceability"),"required"))
    rebase(field(field(field(id,"load"),"documentationSummary"),"exclude"))
    for (i = 1; i <= length(text); ) {
        if (i in patch) { printf "%s", patch[i]; i = resume[i] }
        else printf "%s", substr(text, i++, 1)
    }
}
