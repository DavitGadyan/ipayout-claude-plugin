// The YAML subset the plugin's frontmatter (skills, agents, eval cases) stays in — shared by the tests.
/**
 * The YAML subset frontmatter must stay in: one `key: value` per line (or an indented list/continuation), plain values
 * without the characters that end or change a plain YAML scalar (`: `, ` #`, a leading indicator), quoted values
 * closed. Returns {fields} or throws with the line.
 */
export function frontmatter(text, file) {
  const m = String(text).match(/^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/);
  if (!m) throw new Error(`${file}: no frontmatter block`);
  const fields = {};
  let last = null;
  for (const [i, line] of m[1].split(/\r?\n/).entries()) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (/^\s/.test(line)) { if (!last) throw new Error(`${file}:${i + 2}: indented line without a key`); continue; }
    const kv = line.match(/^([A-Za-z][\w-]*):(?:\s+(.*))?$/);
    if (!kv) throw new Error(`${file}:${i + 2}: not "key: value": ${line.slice(0, 80)}`);
    const [, key, raw = ""] = kv;
    let value = raw.trim();
    if (/^"/.test(value)) {
      if (!/^"(?:[^"\\]|\\.)*"$/.test(value)) throw new Error(`${file}:${i + 2}: unclosed double-quoted value`);
      value = JSON.parse(value);
    } else if (/^'/.test(value)) {
      if (!/^'(?:[^']|'')*'$/.test(value)) throw new Error(`${file}:${i + 2}: unclosed single-quoted value`);
      value = value.slice(1, -1).replace(/''/g, "'");
    } else if (value) {
      if (/^[[{&*!|>%@`]/.test(value) && !/^\[.*\]$/.test(value)) throw new Error(`${file}:${i + 2}: value starts with a YAML indicator — quote it`);
      if (/:\s/.test(value) || /:$/.test(value)) throw new Error(`${file}:${i + 2}: ": " inside an unquoted value (YAML reads it as a mapping) — reword or quote it`);
      if (/\s#/.test(value)) throw new Error(`${file}:${i + 2}: " #" inside an unquoted value (YAML reads a comment) — reword or quote it`);
    }
    if (key in fields) throw new Error(`${file}:${i + 2}: duplicate key ${key}`);
    fields[key] = value;
    last = key;
  }
  return fields;
}
