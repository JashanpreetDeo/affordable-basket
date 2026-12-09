import { validBasketAmount, amountFitsProduct } from '../shared/weight-pricing.js';
const snapshotKeys=['name','size','imageUrl','manufacturerBrand','brand','storeName','retailer','retailerProductId','storeId','sourceUrl','purchaseUnit'];
export function normalizeBasketPostalCode(value){
 const code=String(value??'').toUpperCase().replace(/\s/g,'');
 if(!/^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTVWXYZ]\d[ABCEGHJ-NPRSTVWXYZ]\d$/.test(code))throw new Error('Enter a valid Canadian postal code.');
 return code;
}
function safeUrl(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}}
export function cleanBasketItems(items,products=[]){
 if(!Array.isArray(items)||items.length>50)throw new Error('A saved basket can contain up to 50 different products.');
 const seen=new Set(),map=new Map(products.map(p=>[p.id,p]));
 return items.map(item=>{
  if(!item||!Number.isSafeInteger(item.productId)||item.productId<1||!validBasketAmount(item)||seen.has(item.productId))throw new Error('Basket products need unique IDs, valid package quantities and valid weights.');
  seen.add(item.productId);
  const source=map.get(item.productId)??item.snapshot??{};
  if ((map.has(item.productId)||source.purchaseUnit) && !amountFitsProduct(item,source)) throw new Error('Choose a valid weight or package quantity before saving.');
  const snapshot={};
  for(const key of snapshotKeys){
   if(key==='storeId'){if(Number.isSafeInteger(source[key])&&source[key]>0)snapshot[key]=source[key];}
   else if(key==='purchaseUnit'){if(['weight','package'].includes(source[key]))snapshot[key]=source[key];}
   else if(key==='imageUrl'||key==='sourceUrl'){const url=safeUrl(source[key]);if(url&&url.length<=2000)snapshot[key]=url;}
   else if(typeof source[key]==='string')snapshot[key]=source[key].slice(0,key==='name'?200:120);
  }
  return {productId:item.productId,quantity:item.quantity,...(item.weightGrams!==undefined?{weightGrams:item.weightGrams}:{}),snapshot};
 });
}
export function cloudBasketError(error){
 if(error?.code==='40001')return 'This basket changed on another device. Load the latest saved basket before saving again.';
 if(['42P01','PGRST202','PGRST205'].includes(error?.code))return 'Cloud baskets need database setup. Run the included SQL in Supabase first.';
 if(error?.code==='23514')return 'The saved basket format needs updating. Run the included Supabase SQL before saving weighed items.';
 if(error?.code==='42501'||error?.status===401)return 'Please log in again to access your saved basket.';
 return 'We couldn’t reach your saved basket. Your current list has been kept. Please try again.';
}
export function createCloudBasketService(client){
 async function identity(expectedUserId){
  const {data,error}=await client.auth.getUser();
  if(error)throw error;
  if(!data?.user?.id||data.user.id!==expectedUserId)throw {code:'42501'};
  return data.user.id;
 }
 return {
  async load(userId,postalCode){
   await identity(userId);const code=normalizeBasketPostalCode(postalCode);
   const {data,error}=await client.from('basket_cloud_lists').select('items,revision,updated_at').eq('user_id',userId).eq('postal_code',code).maybeSingle();
   if(error)throw error;
   if(!data)return {items:[],revision:0,exists:false};
   if(!Number.isSafeInteger(data.revision)||data.revision<1)throw new Error('Invalid saved basket version.');
   return {items:cleanBasketItems(data.items),revision:data.revision,updatedAt:data.updated_at,exists:true};
  },
  async save(userId,postalCode,items,products,revision){
   await identity(userId);
   if(!Number.isSafeInteger(revision)||revision<0)throw new Error('Load the saved basket version first.');
   const {data,error}=await client.rpc('save_basket_cloud_list',{p_owner_id:userId,p_postal_code:normalizeBasketPostalCode(postalCode),p_items:cleanBasketItems(items,products),p_expected_revision:revision});
   if(error)throw error;
   const row=Array.isArray(data)?data[0]:data;
   if(!row||!Number.isSafeInteger(row.revision)||row.revision<1)throw new Error('The saved basket could not be confirmed.');
   return {revision:row.revision,updatedAt:row.updated_at};
  },
 };
}
