import { iuiTryParseColor } from "../core/color.ts";
import { IuiError } from "../core/errors.ts";
import { iuiHash } from "../core/random.ts";
import { type CssSheet, readCss } from "./css-reader.ts";
import { readMarkup, hideShownCode } from "./markup-reader.ts";
import { type AuditFile, type AuditProject, IUI_AUDIT_RULES, type IuiAuditRule, type IuiSeverity, isDarkLook } from "./rules.ts";

export interface IuiAuditSource {
  /** Path with forward slashes, relative to the project. */
  path: string;
  text: string;
}

export interface IuiWaiver {
  rule: string;
  /** File or pattern with `*` and `**`. */
  file?: string;
  /** Part of the detail that has to match. */
  value?: string;
  reason: string;
}

export interface IuiAuditConfig {
  rules?: Record<string, IuiSeverity | "off">;
  waivers?: readonly IuiWaiver[];
  /** Files to leave out. */
  ignore?: readonly string[];
}

export interface IuiFinding {
  rule: string;
  title: string;
  severity: IuiSeverity;
  category: IuiAuditRule["category"];
  file: string;
  line: number;
  detail: string;
  help: string;
}

export interface IuiAuditReport {
  /** Worst first, then by file and line. */
  findings: IuiFinding[];
  /** Number of files looked at. */
  checked: number;
  waived: number;
  unusedWaivers: IuiWaiver[];
}

const STYLES = /\.(?:css|scss|less|pcss)$/i;
const PAGES = /\.(?:html?|vue|svelte|astro)$/i;
const CODE = /\.(?:jsx|tsx|js|ts|mjs|mts)$/i;
const RANK: Record<IuiSeverity, number> = { error: 0, warning: 1, advisory: 2 };

export const iuiCanAudit = (path: string): boolean => (STYLES.test(path) || PAGES.test(path) || CODE.test(path)) && !/\.min\.\w+$|\.d\.[mc]?ts$/.test(path);

/** Whether a path fits a pattern. `*` stays within a folder, `**` does not. */
export function iuiMatchPath(path: string, pattern: string): boolean {
  const source = pattern
    .replace(/^\.\//, "")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\/|\*\*|\*|\?/g, (part) => ({ "**/": "(?:.*/)?", "**": ".*", "*": "[^/]*", "?": "[^/]" })[part]!);
  return new RegExp(`^(?:${source})(?:/.*)?$`).test(path);
}

/** Reads and checks an object that came from a config file. */
export function iuiReadAuditConfig(raw: unknown): IuiAuditConfig {
  const fail = (what: string): never => {
    throw new IuiError("invalid-argument", `audit config: ${what}`);
  };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return fail("expected an object");
  const { rules = {}, waivers = [], ignore = [], ...rest } = raw as Record<string, unknown>;
  const [unknown] = Object.keys(rest).filter((key) => key !== "$schema");
  if (unknown) fail(`"${unknown}" is not a known setting`);
  const known = new Set(IUI_AUDIT_RULES.map((rule) => rule.id));
  if (typeof rules !== "object" || rules === null) fail("rules must be an object");
  for (const [id, level] of Object.entries(rules as object)) {
    if (!known.has(id)) fail(`there is no rule "${id}"`);
    if (!["off", "error", "warning", "advisory"].includes(level as string)) fail(`rule "${id}" must be off, advisory, warning or error`);
  }
  if (!Array.isArray(ignore) || !ignore.every((entry) => typeof entry === "string")) fail("ignore must be a list of patterns");
  if (!Array.isArray(waivers)) fail("waivers must be a list");
  for (const waiver of waivers as Partial<IuiWaiver>[]) {
    if (!known.has(String(waiver?.rule))) fail(`a waiver names the unknown rule "${String(waiver?.rule)}"`);
    if (typeof waiver.reason !== "string" || waiver.reason.trim() === "") fail(`the waiver for "${waiver.rule}" needs a reason`);
    if (waiver.value !== undefined && waiver.file === undefined && waiver.value === "*") fail("a waiver for any value has to name a file");
  }
  return { rules, waivers, ignore } as IuiAuditConfig;
}

interface InlineWaiver {
  rules: string[];
  line: number;
  wholeFile: boolean;
  used: boolean;
  reason: string;
}

function readInlineWaivers({ path, text: source }: IuiAuditSource): InlineWaiver[] {
  if (!source.includes("iui-allow")) return [];
  const text = STYLES.test(path) ? source : hideShownCode(source, CODE.test(path));
  return text.split("\n").flatMap((content, i) => {
    const match = /iui-allow(-file)?[ \t]+([\w-]+(?:[ \t]*,[ \t]*[\w-]+)*)/.exec(content);
    if (!match) return [];
    const [rest = ""] = content.slice(match.index + match[0].length).split(/\*\/|-->|\}/, 1);
    const reason = rest.trimStart();
    return [{ rules: match[2]!.split(",").map((rule) => rule.trim()), line: i + 1, wholeFile: match[1] !== undefined, used: false, reason: reason.startsWith(":") ? reason.slice(1).trim() : "" }];
  });
}

function parse({ path, text }: IuiAuditSource): AuditFile {
  if (STYLES.test(path)) return { path, sheets: [readCss(text, { dialect: !path.endsWith(".css") })], elements: [], components: [], isPage: false };
  const { elements, components, styles } = readMarkup(text, CODE.test(path));
  const sheets = styles.map(({ css, line }) => readCss(css, { firstLine: line, dialect: true }));
  const attributes = elements.flatMap((element): CssSheet[] => {
    const style = element.attributes.get("style");
    return style ? [readCss(`[style] {${style}}`, { firstLine: element.line })] : [];
  });
  return { path, sheets: [...sheets, ...attributes], elements, components, isPage: elements.some(({ tag }) => tag === "html" || tag === "body") };
}

function survey(files: readonly AuditFile[]): AuditProject {
  const project: AuditProject = { light: new Map(), dark: new Map(), calmsEverything: false, calmed: new Set(), outlinesFocus: false, labelled: new Set() };
  const dark = new Map<string, string>();
  for (const { sheets, elements, components } of files) {
    for (const rule of sheets.flatMap((sheet) => sheet.rules)) {
      const calm = rule.conditions.some((condition) => /prefers-reduced-motion:\s*reduce/.test(condition));
      if (calm && rule.selectors.some((selector) => /^\*/.test(selector)) && rule.declarations.some(({ prop }) => /^(?:animation|transition)/.test(prop))) project.calmsEverything = true;
      if (rule.selectors.some((selector) => /^\*?:focus(?:-visible)?$/.test(selector)) && rule.declarations.some(({ prop, value }) => /^outline(?:-style)?$/.test(prop) && !/^(?:none|0(?:px)?)\b/.test(value))) project.outlinesFocus = true;
      const variables = rule.declarations.filter(({ prop }) => prop.startsWith("--"));
      if (variables.length === 0) continue;
      if (calm) for (const { prop } of variables) project.calmed.add(prop);
      const isRoot = rule.selectors.some((selector) => /^(?::root|html|body|:host)/.test(selector));
      // Only a switch for the whole page counts, not a dark footer or a dark card.
      const isDark = isDarkLook(rule) && (isRoot || rule.selectors.some((selector) => !/[\s>+~]/.test(selector)));
      const plain = rule.conditions.every((condition) => /^@(?:layer|supports)/.test(condition)) && rule.selectors.some((selector) => /^(?::root|html|body|:host)$/.test(selector));
      for (const { prop, value } of variables) {
        if (isDark) dark.set(prop, dark.get(prop) ?? value);
        else if (isRoot && plain && !project.light.has(prop)) project.light.set(prop, value);
      }
    }
    for (const { tag, attributes, opaque } of [...elements, ...components]) {
      if (!(opaque ? /label/i : /^label$/).test(tag) || !attributes.has("for")) continue;
      // A label that code connects could belong to any field.
      project.labelled.add(attributes.get("for") ?? "*");
    }
  }
  if (dark.size > 0) project.dark = new Map([...project.light, ...dark]);
  return project;
}

function sameValue(detail: string, wanted: string): boolean {
  if (detail.toLowerCase().includes(wanted.toLowerCase())) return true;
  const color = iuiTryParseColor(wanted);
  if (!color) return false;
  // Colours are compared by what they look like, not by how they are written.
  const words = detail.match(/#[\da-f]{3,8}\b|\b[a-z]+\([^()]*\)|\b[a-z]+\b/gi) ?? [];
  return words.some((word) => {
    const other = iuiTryParseColor(word);
    return other !== null && (["r", "g", "b", "a"] as const).every((key) => Math.abs(other[key] - color[key]) < 0.003);
  });
}

/**
 * Checks styles and markup for things that harm people or look automatic. Works on text
 * alone. Whatever cannot be known for certain is passed over in silence.
 */
export function iuiAudit(sources: readonly IuiAuditSource[], config: IuiAuditConfig = {}): IuiAuditReport {
  const { rules = {}, waivers = [], ignore = [] } = config;
  const chosen = sources.filter(({ path }) => iuiCanAudit(path) && !ignore.some((pattern) => iuiMatchPath(path, pattern)));
  const files = chosen.map(parse);
  const project = survey(files);
  const findings: IuiFinding[] = [];
  const used = new Set<IuiWaiver>();
  const unusedInline: IuiWaiver[] = [];
  let waived = 0;
  files.forEach((file, i) => {
    const allowed = readInlineWaivers(chosen[i]!);
    for (const rule of IUI_AUDIT_RULES) {
      const severity = rules[rule.id] ?? rule.severity;
      if (severity === "off") continue;
      const seen = new Set<string>();
      rule.check(file, project, (line, detail) => {
        const key = `${line}|${detail}`;
        if (seen.has(key)) return;
        seen.add(key);
        const note = allowed.find((entry) => (entry.rules.includes(rule.id) || entry.rules.includes("all")) && (entry.wholeFile || entry.line === line || entry.line === line - 1));
        const listed = waivers.find((entry) => entry.rule === rule.id && (!entry.file || iuiMatchPath(file.path, entry.file)) && (!entry.value || entry.value === "*" || sameValue(detail, entry.value)));
        if (note) note.used = true;
        if (listed) used.add(listed);
        if (note || listed) {
          waived++;
          return;
        }
        const { id, title, category, help } = rule;
        findings.push({ rule: id, title, severity, category, file: file.path, line, detail, help });
      });
    }
    for (const entry of allowed) if (!entry.used) unusedInline.push({ rule: entry.rules.join(", "), file: `${file.path}:${entry.line}`, reason: entry.reason });
  });
  findings.sort((a, b) => RANK[a.severity] - RANK[b.severity] || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  return { findings, checked: files.length, waived, unusedWaivers: [...waivers.filter((waiver) => !used.has(waiver)), ...unusedInline] };
}

/** 0 for clean, 2 when something needs work. Advisories alone count as clean. */
export const iuiAuditExitCode = ({ findings }: IuiAuditReport): 0 | 2 => (findings.some(({ severity }) => severity !== "advisory") ? 2 : 0);

/** Characters that could steer a terminal are dropped, since details quote foreign files. */
const printable = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");

export function iuiFormatAudit(report: IuiAuditReport): string {
  const count = (severity: IuiSeverity) => report.findings.filter((finding) => finding.severity === severity).length;
  const lines = report.findings.flatMap(({ file, line, severity, rule, title, detail, help }) => [`${printable(file)}:${line}  ${severity}  ${rule}`, `  ${title}: ${printable(detail)}`, `  ${help}`, ""]);
  for (const waiver of report.unusedWaivers) lines.push(`unused waiver for ${waiver.rule}${waiver.file ? ` in ${printable(waiver.file)}` : ""}`);
  const waived = report.waived > 0 ? `, ${report.waived} waived` : "";
  lines.push(`${report.checked} files checked: ${count("error")} errors, ${count("warning")} warnings, ${count("advisory")} advisories${waived}`);
  return lines.join("\n");
}

/** Report for code scanning services. */
export function iuiAuditToSarif(report: IuiAuditReport, version = "0.0.0"): object {
  const present = IUI_AUDIT_RULES.filter(({ id }) => report.findings.some(({ rule }) => rule === id));
  const copies = new Map<string, number>();
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "impactful-ui",
            version,
            rules: present.map(({ id, title, help }) => ({ id, shortDescription: { text: title }, help: { text: help } })),
          },
        },
        results: report.findings.map(({ rule, severity, title, detail, file, line }) => {
          // Lines are left out, so that moving code does not turn old findings into new ones.
          const base = [rule, file, detail.replace(/\s+/g, " ")].map((part) => `${part.length}:${part}`).join("");
          const copy = (copies.get(base) ?? 0) + 1;
          copies.set(base, copy);
          return {
            ruleId: rule,
            level: severity === "advisory" ? "note" : severity,
            message: { text: `${title}: ${detail}` },
            partialFingerprints: { iuiFinding: iuiHash(`${base}#${copy}`).toString(16) },
            locations: [{ physicalLocation: { artifactLocation: { uri: encodeURI(file) }, region: { startLine: Math.max(1, line) } } }],
          };
        }),
      },
    ],
  };
}

/** Lines that GitHub Actions shows next to the code. */
export function iuiAuditToAnnotations(report: IuiAuditReport): string {
  const data = (text: string) => text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  const property = (text: string) => data(text).replace(/:/g, "%3A").replace(/,/g, "%2C");
  const levels = { error: "error", warning: "warning", advisory: "notice" } as const;
  return report.findings
    .map(({ severity, file, line, rule, title, detail }) => `::${levels[severity]} file=${property(file)},line=${line},title=${property(rule)}::${data(`${title}: ${detail}`)}`)
    .join("\n");
}
