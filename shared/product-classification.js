import { normalizeName } from './product-identity.js';
import { isFreshProduce, produceDescriptor } from './produce-identity.js';

// Replacements share a purpose, not necessarily a brand, barcode or package.
// Specific names override noisy retailer categories. A specific category leaf
// also supports product types that have never appeared in this rule list.
const rules = [
  ['fabric-softener', 'household', /\b(fabric softener|fabric conditioner|dryer sheets?)\b/],
  ['dishwasher-detergent', 'household', /\b(dishwasher (?:detergent|pods?|tablets?|tabs?|gel)|automatic dishwashing)\b/],
  ['dish-soap', 'household', /\b(dish (?:soap|liquid|detergent)|dishwashing liquid|washing up liquid)\b/],
  ['laundry-detergent', 'household', /\b(laundry (?:detergent|pods?|liquid|powder)|detergent pods?)\b/],
  ['toilet-paper', 'household', /\b(toilet (?:paper|tissue)|bathroom tissue)\b/],
  ['paper-towels', 'household', /\b(paper towels?|kitchen towels?)\b/],
  ['facial-tissue', 'household', /\b(facial tissues?|tissue boxes?)\b/],
  ['disinfecting-wipes', 'household', /\b(disinfecting|disinfectant|antibacterial|surface|cleaning) wipes?\b/],
  ['baby-wipes', 'baby', /\bbaby wipes?\b/],
  ['diapers', 'baby', /\b(diapers?|nappies|training pants|pull ups)\b/],
  ['shampoo-conditioner', 'personal-care', /\b(?:2 in 1|two in one)\b.*\b(shampoo|conditioner)\b|\bshampoo (?:and |with )?conditioner\b/],
  ['hair-body-wash', 'personal-care', /\b(shampoo|hair) (?:and |with )?body wash\b/],
  ['dry-shampoo', 'personal-care', /\bdry shampoo\b/],
  ['leave-in-conditioner', 'personal-care', /\bleave in (?:hair )?conditioner\b/],
  ['shampoo', 'personal-care', /\bshampoos?\b/],
  ['conditioner', 'personal-care', /\bconditioners?\b/],
  ['hair-mask', 'personal-care', /\bhair (?:masks?|treatments?)\b/],
  ['body-wash', 'personal-care', /\b(body wash|shower gel|body cleansers?)\b/],
  ['hand-soap', 'personal-care', /\b(hand soaps?|hand wash|liquid hand soap)\b/],
  ['bar-soap', 'personal-care', /\b(bar soaps?|soap bars?|beauty bars?)\b/],
  ['body-lotion', 'personal-care', /\b(body lotions?|body creams?|body moisturizers?)\b/],
  ['face-cleanser', 'personal-care', /\b(facial cleansers?|face wash|face cleansers?)\b/],
  ['face-moisturizer', 'personal-care', /\b(face|facial) (?:creams?|moisturizers?|lotions?)\b/],
  ['toothpaste', 'personal-care', /\btoothpastes?\b/],
  ['toothbrush', 'personal-care', /\btoothbrush(?:es)?\b/],
  ['mouthwash', 'personal-care', /\b(mouthwash|mouth rinse)\b/],
  ['deodorant', 'personal-care', /\b(deodorants?|antiperspirants?)\b/],
  ['shaving-cream', 'personal-care', /\b(shaving|shave) (?:creams?|gels?|foams?)\b/],
  ['batteries', 'household', /\bbatter(?:y|ies)\b/],
  ['light-bulbs', 'household', /\b(light bulbs?|led bulbs?)\b/],
  ['razor-refills', 'personal-care', /\b(razor blades?|razor (?:refills?|cartridges?))\b/],
  ['phone-case', 'household', /\b(phone|iphone|galaxy)\b.*\b(case|cover)\b/],
  // Compound foods precede ingredient words: butter cookies are not butter.
  ['ice-cream', 'food', /\b(ice cream|gelato)\b/],
  ['cookies', 'food', /\b(cookies?|biscuits?)\b/],
  ['rice-cakes', 'food', /\brice (?:cakes?|crackers?)\b/],
  ['cake', 'food', /\b(cakes?|muffins?)\b/],
  ['chocolate', 'food', /\b(chocolate eggs?|easter eggs?|milk chocolate|dark chocolate|white chocolate)\b/],
  ['breadcrumbs', 'food', /\b(breadcrumbs|bread crumbs|croutons)\b/],
  ['pasta-sauce', 'food', /\b(pasta sauce|tomato sauce|spaghetti sauce)\b/],
  ['soup', 'food', /\bsoups?\b/],
  ['sandwich', 'food', /\bsandwich(?:es)?\b/],
  ['salad', 'food', /\bsalads?\b/],
  ['noodles', 'food', /\bnoodles?\b/],
  ['peanut-butter', 'food', /\bpeanut butter\b/],
  ['nut-butter', 'food', /\b(?:almond|cashew|sunflower|hazelnut) butter\b/],
  ['jam', 'food', /\b(jams?|jelly|jellies|fruit spread|strawberry spread|raspberry spread)\b/],
  ['bread', 'food', /\bbread\b/],
  ['chips', 'food', /\b(potato chips|tortilla chips|crisps)\b/],
  ['milk', 'food', /\bmilk\b/],
  ['eggs', 'food', /\beggs?\b/],
  ['butter', 'food', /\bbutter\b/],
  ['rice', 'food', /\brice\b/],
  ['ketchup', 'food', /\bketchup\b/],
  ['yogurt', 'food', /\b(yogurt|yoghurt)\b/],
  ['pasta', 'food', /\b(pasta|spaghetti|penne|macaroni|fusilli)\b/],
  ['cheese', 'food', /\bcheese\b/],
  ['coffee', 'food', /\bcoffee\b/],
  ['flour', 'food', /\bflour\b/],
  ['sugar', 'food', /\bsugar\b/],
  ['juice', 'food', /\bjuice\b/],
];
const simpleFoodStart = rules.findIndex(([type]) => type === 'peanut-butter');
const broadCategory = /^(?:all|products?|grocer(?:y|ies)|food|food and drink|beverages?|pantry|bakery|deli|snacks?|dairy|frozen|produce|fruits?|vegetables?|meat|seafood|household|household essentials|cleaning|cleaning supplies|health|pharmacy|health and beauty|beauty|personal care|personal care and beauty|hair care|haircare|skin care|skincare|body care|oral care|baby|baby care|pets?|pet care|pet supplies|accessories|makeup|makeup and accessories|other|miscellaneous|general merchandise|unknown|uncategorized|uncategorised|special offers|featured|new|sale|bulk|international|wellness|seasonal)$/;
const medical = /\b(medications?|medicines?|medicated|drug facts|pain relief|painkillers?|tablets? for|ibuprofen|acetaminophen|paracetamol|aspirin|antihistamine|insulin|prescription|infant formula|baby formula|contact lens(?:es)?|medical devices?|supplements?|vitamins?)\b/;
const restrictedCategory = /\b(medicines?|medications?|vitamins?|supplements?|baby formula|infant formula|medical devices?|pesticides?|insecticides?)\b/;

function stringValues(value) {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringValues);
  if (value && typeof value === 'object') return stringValues(value.name ?? value.label ?? '');
  return [];
}
function categoryParts(product) {
  return [...new Set([
    ...stringValues(product.categoryName ?? product.category_name),
    ...stringValues(product.categoryPath ?? product.category_path),
    ...stringValues(product.category),
  ].flatMap(value => value.split(/\s*(?:>|\/|»|\|)\s*/)).map(categoryText).filter(Boolean))];
}
function categoryText(value) {return normalizeName(typeof value==='string'?value.replace(/[&+]/g,' and '):value);}
function specificCategory(product) {
  const named = stringValues(product.categoryName ?? product.category_name).flatMap(value => value.split(/\s*(?:>|\/|»|\|)\s*/)).at(-1);
  const path = stringValues(product.categoryPath ?? product.category_path ?? product.category).flatMap(value => value.split(/\s*(?:>|\/|»|\|)\s*/)).at(-1);
  return [named, path].map(categoryText).find(value => value && value.length <= 100 &&
    !broadCategory.test(value) && !/\b(?:and|or)\b/.test(value)) ?? null;
}
function categoryKey(value) {
  return value.split(' ').map(word => word.endsWith('ies') ? `${word.slice(0,-3)}y` :
    word.length > 3 && !/(?:ss|us|is)$/.test(word) ? word.replace(/s$/, '') : word).join(' ');
}
function known(text, subset = rules) {
  const found = subset.find(([, , pattern]) => pattern.test(text));
  return found ? {type:found[0], domain:found[1]} : null;
}
function domainFrom(parts) {
  const path = parts.join(' ');
  if (/\b(pets?|dogs?|cats?|kittens?|puppies|birds?|fish food)\b/.test(path)) return 'pet';
  if (/\b(baby|babies|infant|toddler)\b/.test(path)) return 'baby';
  if (/\b(household|cleaning|laundry|hardware)\b/.test(path)) return 'household';
  if (/\b(personal care|hair care|oral care|beauty|skin care|cosmetics)\b/.test(path)) return 'personal-care';
  if (/\b(food|bakery|dairy|pantry|frozen|deli|beverages|produce)\b/.test(path)) return 'food';
  return 'unspecified';
}
function petProfile(name, parts) {
  const context = `${name} ${parts.join(' ')}`;
  if (!/\b(dog|dogs|puppy|puppies|cat|cats|kitten|kittens|pet|pets|bird|birds)\b/.test(context)) return null;
  // "Birds Eye" in a human-food title is not pet-food evidence.
  if(domainFrom(parts)!=='pet'&&!/\b(food|kibble|feed|birdseed|bird seed|treats?|chews?|biscuits?|litter)\b/.test(name))return null;
  const species = /\b(dogs?|pupp(?:y|ies))\b/.test(context) ? 'dog' : /\b(cats?|kittens?)\b/.test(context) ? 'cat' : /\bbirds?\b/.test(context) ? 'bird' : null;
  const type = /\b(litter|litterbox)\b/.test(context) ? 'litter' :
    /\b(treats?|chews?|biscuits?)\b/.test(name) ? 'treat' :
    /\b(food|kibble|feed|birdseed|bird seed)\b/.test(context) ? 'food' : null;
  if (!type) return null;
  return {type:`pet-${type}`, domain:'pet', species,
    lifeStage:/\b(pupp(?:y|ies)|kittens?)\b/.test(context) ? 'young' : /\bsenior\b/.test(name) ? 'senior' : /\badult\b/.test(name) ? 'adult' : null,
    form:/\b(wet|canned|pate)\b/.test(context) ? 'wet' : /\b(dry|kibble)\b/.test(context) ? 'dry' : null};
}
function compatibility(profile, name) {
  const result = {};
  if (/\b(concentrate|concentrated)\b/.test(name)) result.concentration = /\b(\d+)\s*x\b/.exec(name)?.[1] ?? 'concentrated';
  if (profile.type === 'eggs') result.form = /\begg whites?\b/.test(name) ? 'whites' : /\bliquid\b/.test(name) ? 'liquid' : /\bsubstitute\b/.test(name) ? 'substitute' : 'shell';
  if (profile.type === 'milk') {
    result.base = /\b(oat|almond|soy|soya|coconut|rice|cashew)\b/.exec(name)?.[0]?.replace('soya','soy') ?? 'dairy';
    result.form = /\b(powder|powdered)\b/.test(name) ? 'powder' : /\bevaporated\b/.test(name) ? 'evaporated' : /\bcondensed\b/.test(name) ? 'condensed' : 'liquid';
  }
  if (profile.type === 'coffee') result.form = /\b(pods?|capsules?|instant|ground|whole beans?)\b/.exec(name)?.[0]?.replace(/s$/, '') ?? null;
  if (profile.type === 'chips') result.base = /\b(potato|tortilla)\b/.exec(name)?.[0] ?? null;
  if (profile.type === 'laundry-detergent') result.form = /\b(pods?|tablets?|capsules?)\b/.test(name) ? 'dose' : /\bpowder\b/.test(name) ? 'powder' : /\b(liquid|gel)\b/.test(name) ? 'liquid' : null;
  if (profile.type === 'batteries') {
    result.format = /\b(aaaa|aaa|aa|c|d|9v|cr\d{4}|lr\d{2,4})\b/.exec(name)?.[0] ?? null;
    result.rechargeable = /\brechargeable\b/.test(name);
  }
  if (profile.type === 'diapers') {
    result.size = /\b(?:size|stage)\s*(\d{1,2}|newborn|preemie)\b/.exec(name)?.[1] ?? /\b(newborn|preemie)\b/.exec(name)?.[0] ?? null;
    result.form = /\b(training pants|pull ups)\b/.test(name) ? 'training' : 'diaper';
  }
  if (profile.type === 'light-bulbs') {
    result.base = /\b(e\d{2}|gu\d{2}|g\d{1,2}|b\d{2})\b/.exec(name)?.[0] ?? null;
    result.voltage = /\b(\d{2,3})\s*v(?:olts?)?\b/.exec(name)?.[1] ?? null;
  }
  if (profile.type === 'phone-case') result.model = /\b(iphone \d{1,2}(?: pro)?(?: max| plus| mini)?|galaxy [as]\d{1,2}(?: ultra| plus)?)\b/.exec(name)?.[0] ?? null;
  if (profile.type === 'toothbrush') result.form = /\b(refill|replacement heads?)\b/.test(name) ? 'head' : /\b(electric|powered|battery)\b/.test(name) ? 'powered' : 'manual';
  if (profile.domain === 'personal-care') result.audience = /\b(baby|babies|infant)\b/.test(name) ? 'baby' : /\b(kids?|children)\b/.test(name) ? 'child' : 'general';
  return result;
}

export function classifyProduct(product = {}) {
  const name = normalizeName(product.name).replace(/\b([23])in1\b/g,'$1 in 1');
  const parts = categoryParts(product);
  if (medical.test(name) || restrictedCategory.test(parts.join(' '))) return {type:null,domain:'restricted',reason:'review_required'};
  const produce = isFreshProduce(product) && produceDescriptor(product);
  if (produce) return {type:`produce:${produce.category}`,domain:'food',evidence:'produce',compatibility:{}};
  const pet = petProfile(name, parts);
  if (pet) return {...pet,evidence:'name-and-category',compatibility:{species:pet.species,lifeStage:pet.lifeStage,form:pet.form}};

  const category = specificCategory(product);
  const nameProfile = known(name);
  const categoryProfile = category && known(category);
  // Names explicitly describing a use take priority over incorrect categories.
  // Generic ingredient words yield to specific non-food category evidence.
  let profile = known(name, rules.slice(0,simpleFoodStart));
  if (/\b[23] in 1\b/.test(name) && /\b(shampoo|conditioner|hair care)\b/.test(`${name} ${parts.join(' ')}`)) {
    profile = {type:/\b3 in 1\b/.test(name)?'hair-body-combination':'shampoo-conditioner',domain:'personal-care'};
  }
  if (!profile && categoryProfile && categoryProfile.domain !== 'food') profile = categoryProfile;
  let domain = domainFrom(parts);
  if(/\b(dogs?|cats?|pupp(?:y|ies)|kittens?)\b/.test(name)&&/\b(shampoo|conditioner|wash|grooming)\b/.test(name))domain='pet';
  // A specific leaf such as "Frozen Pizza" is stronger than the ingredient
  // "cheese" in its title. This is also the open-ended path for new categories.
  if (!profile && category) profile = categoryProfile ?? {type:`category:${categoryKey(category)}`,domain};
  profile ??= nameProfile;
  if (!profile) return {type:null,domain,reason:'type_unknown'};
  if (/\b(gift set|gift pack|starter kit|bundle|variety pack)\b/.test(name)) profile = {...profile,type:`${profile.type}:kit`};
  // A pet/baby category cannot silently become an adult food or cosmetic.
  if (['pet','baby'].includes(domain) && profile.domain !== domain) profile = {...profile,domain};
  const details=compatibility(profile,name);
  if(profile.domain==='pet')details.species=/\b(dogs?|pupp(?:y|ies))\b/.test(`${name} ${parts.join(' ')}`)?'dog':/\b(cats?|kittens?)\b/.test(`${name} ${parts.join(' ')}`)?'cat':null;
  return {...profile,evidence:nameProfile?.type === profile.type ? 'name' : 'category',category,compatibility:details};
}

export function compareProductTypes(original, candidate) {
  const left = classifyProduct(original), right = classifyProduct(candidate);
  if (left.reason === 'review_required' || right.reason === 'review_required') return {compatible:false,reason:'review_required',left,right};
  if (!left.type || !right.type) return {compatible:false,reason:'type_unknown',left,right};
  if (left.type !== right.type || (left.domain !== 'unspecified' && right.domain !== 'unspecified' && left.domain !== right.domain)) return {compatible:false,reason:'different_type',left,right};
  if (left.type === 'razor-refills' || (left.type==='toothbrush'&&left.compatibility.form==='head')) return {compatible:false,reason:'compatibility_unknown',left,right};
  const required = {batteries:['format'],diapers:['size'],'light-bulbs':['base','voltage'],'phone-case':['model'],'pet-food':['species'],'pet-treat':['species'],'pet-litter':['species']};
  if(left.domain==='pet'&&(!left.compatibility.species||!right.compatibility.species))return {compatible:false,reason:'compatibility_unknown',left,right};
  if ((required[left.type] ?? []).some(key => !left.compatibility[key] || !right.compatibility[key])) return {compatible:false,reason:'compatibility_unknown',left,right};
  const keys = new Set([...Object.keys(left.compatibility),...Object.keys(right.compatibility)]);
  if ([...keys].some(key => (left.compatibility[key] ?? null) !== (right.compatibility[key] ?? null))) return {compatible:false,reason:'different_form',left,right};
  return {compatible:true,left,right};
}

// Count nouns matter: rolls and sheets cannot be converted to one another.
// This parser extends alternatives only; exact-product identity stays unchanged.
const countUnits = {roll:'rolls',rolls:'rolls',sheet:'sheets',sheets:'sheets',wipe:'wipes',wipes:'wipes',
  pod:'pods',pods:'pods',capsule:'pods',capsules:'pods',tablet:'tablets',tablets:'tablets',tab:'tablets',tabs:'tablets',
  diaper:'diapers',diapers:'diapers',pad:'pads',pads:'pads',liner:'liners',liners:'liners',tampon:'tampons',tampons:'tampons',
  bag:'bags',bags:'bags',battery:'batteries',batteries:'batteries',unit:'items',units:'items'};
export function parseCountPackage(value) {
  const text = normalizeName(typeof value==='string'?value.replace(/×/g,'x'):value).replace(/\b(?:pack of|box of)\s+/g,'').replace(/\b(?:per pack|per box)\b/g,'').trim();
  const match = /^(?:(\d+)\s*x\s*)?(\d+)\s*([a-z]+)$/.exec(text);
  const unit = match && countUnits[match[3]];
  if (!unit) return null;
  const amount = Number(match[1] ?? 1) * Number(match[2]);
  return Number.isSafeInteger(amount) && amount > 0 ? {dimension:'count',amount,unit} : null;
}
