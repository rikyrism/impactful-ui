# Security

## Reporting

Please report weaknesses in private through [GitHub security advisories](https://github.com/rikyrism/impactful-ui/security/advisories/new), not in a public issue. Describe the steps and what an attacker gains.

Only the newest version gets fixes.

## What to know when using it

- `iuiParseExpression`, `IuiPath.parse`, `IuiVectorClip` and `iuiAudit` never run what they read. Limit the size of input that comes from strangers all the same.
- Scene modules given to `export`, `scene2d render` and `timeline check` are programs and **are** run. Only use files you trust.
- Pictures named inside a clip are loaded only when you load them.
