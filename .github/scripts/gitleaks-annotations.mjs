/**
 * Publica os achados do Gitleaks como anotações do check.
 *
 * Por que isto existe: o job de secret scanning falhava com "exit status 1" e
 * nem o log nem o artefato do relatório abriam do lado de fora do CI (o blob
 * devolvia EOF). Dava para saber que havia um segredo, nunca qual arquivo e
 * qual regra. Anotação de check vai pela API do GitHub, então é legível.
 *
 * Sai com código 1 quando há achado: o job precisa falhar por causa disso.
 * O `Match` já vem mascarado porque a varredura roda com `--redact`.
 */
import { readFileSync } from 'node:fs';

let findings = [];
try {
  findings = JSON.parse(readFileSync('gitleaks-report.json', 'utf8'));
} catch {
  console.log('Relatório ausente ou vazio: nenhum achado.');
}

if (!Array.isArray(findings) || findings.length === 0) {
  console.log('Nenhum segredo encontrado.');
  process.exit(0);
}

for (const finding of findings) {
  const file = String(finding.File ?? '').replace(/^.*?\/meufinanceiro\//, '');
  const line = finding.StartLine ?? 1;
  const rule = finding.RuleID ?? 'regra-desconhecida';
  const description = finding.Description ?? 'possível segredo';
  const where = finding.Commit ? `commit ${String(finding.Commit).slice(0, 8)}` : 'working tree';

  // `Match`/`Secret` vêm mascarados por `--redact`; `Line` é a linha inteira,
  // também mascarada — é ela que mostra se o achado é código de verdade ou um
  // comentário/documentação. Sem isso, a anotação dizia só o arquivo, e a linha
  // apontada podia não conter segredo nenhum.
  const snippet = String(finding.Line ?? finding.Match ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);

  // `::error file=…,line=…,title=…::mensagem` é o formato de anotação do Actions.
  console.log(
    `::error file=${file},line=${line},title=Segredo (${rule})::` +
      `${rule} em ${file}:${line} — ${description} (${where}) | ${snippet}`
  );
}

console.log(`\n${findings.length} achado(s). Relatório completo no artefato gitleaks-report.`);
process.exit(1);
