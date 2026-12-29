// Secret detection, shared by the guard (files Claude writes) and the approvals (text of new work items).
const SECRET_PATTERNS = [
  [/-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/, "private key"],
  [/AKIA[0-9A-Z]{16}/, "AWS access key"],
  [/AccountKey=[A-Za-z0-9+/=]{40,}/, "Azure storage account key"],
  [/SharedAccessKey=[A-Za-z0-9+/=]{30,}/, "Azure shared access key"],
  [/(?:Password|Pwd)=[^;"'\s]{6,};/i, "connection string password"],
  [/xox[baprs]-[0-9A-Za-z-]{10,}/, "Slack token"],
  [/gh[pousr]_[A-Za-z0-9]{36,}/, "GitHub token"],
  [/\b[A-Za-z0-9]{76}AZDO[A-Za-z0-9]{4}\b/, "Azure DevOps personal access token"],
  [/sk-ant-[A-Za-z0-9_-]{20,}/, "Anthropic API key"],
  [/sk-[A-Za-z0-9]{32,}/, "API secret key"],
];

export function checkContent(text) {
  for (const [re, name] of SECRET_PATTERNS) if (re.test(text)) return `content looks like a ${name}. Use a secret store or environment variable`;
  return null;
}
