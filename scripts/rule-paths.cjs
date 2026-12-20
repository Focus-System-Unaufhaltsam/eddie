// Prints every full match path of a Firestore rules file, nested scopes joined, wildcards as {}.
// Usage: node scripts/rule-paths.cjs <file>
const src=require('node:fs').readFileSync(process.argv[2],'utf8')
  // one pass, so '//' inside a string is not taken for a comment
  .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,t=>t[0]==='/'?' ':'""');
const stack=[];const out=new Set();
const re=/match\s+(\/[^\s{]*(?:\{[^}]*\}[^\s{]*)*)\s*\{|\{|\}/g;
for(let m;(m=re.exec(src));){
  if(m[1]!==undefined){
    const p=m[1].replace(/\{[^}=]*=\*\*\}/g,'{**}').replace(/\{(?!\*\*\})[^}]*\}/g,'{}');   // keep recursive wildcards distinct
    const full=stack.filter(Boolean).join('')+p;
    out.add(full);stack.push(p);
  }else if(m[0]==='{')stack.push(null);
  else stack.pop();
}
console.log([...out].sort().join('\n'));
