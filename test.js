const N=require('./note.js'); const pack=require('./snapshot.json');
const d=N.compute(pack);
console.log(JSON.stringify({BTC:{...d.assets.BTC,closes:undefined},ETH:{...d.assets.ETH,closes:undefined}},null,0));
console.table(d.funding); console.table(d.basis.map(b=>({v:b.venue,a:b.asset,c:b.contract,days:b.days.toFixed(1),prem:b.prem.toFixed(2),ann:b.ann.toFixed(2)})));
console.log(d.expiring, d.macro.map(m=>m.ev)); d.desk.forEach(s=>console.log('-',s));
console.log('\n'+N.plainText(d,'Tin Long Vong, CFA'));
// failure handling: drop Deribit + one OKX source
const p2=JSON.parse(JSON.stringify(pack)); delete p2.raw.db_BTC; delete p2.raw.db_ETH; delete p2.raw.tk_ETH; delete p2.raw.cd_ETH;
const d2=N.compute(p2); console.log('\nFAIL CASE venues',d2.venues,'funding',d2.funding.length,'basis',d2.basis.length); d2.desk.forEach(s=>console.log('-',s));
for (const f of ['assetCard']) { N.assetCard('ETH',d2.assets.ETH); N.assetCard('BTC',d.assets.BTC);} N.fundingTable(d2); N.basisBars(d2); N.macroList(d2);
const empty=N.compute({raw:{},errors:{},at:Date.now()}); console.log('EMPTY', empty.desk, N.fundingTable(empty), N.basisBars(empty));
