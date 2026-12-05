// Read-only diagnostic: no token, network request or paid Actor run.
import { readFile } from 'node:fs/promises';
import { compareCatalogBasket } from '../shared/compare.js';
const [file,rawId]=process.argv.slice(2);
if(!file||!/^\d+$/.test(rawId??'')){
  console.error('Usage: node scripts/explain-product-matches.mjs .cache/apify-catalog.json PRODUCT_ID');
  process.exitCode=1;
}else{
  try {
    const catalog=JSON.parse(await readFile(file,'utf8'));
    const result=compareCatalogBasket([{productId:Number(rawId),quantity:1}],catalog);
    console.log(JSON.stringify({diagnosticVersion:catalog.diagnosticVersion??0,searchCoverage:catalog.searchCoverage??[],stores:result.stores.map(store=>({branch:store.name,complete:store.complete,line:store.lines[0]}))},null,2));
  }catch(error){console.error(error.message);process.exitCode=1;}
}
