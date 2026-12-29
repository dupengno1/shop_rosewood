import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Script} from 'node:vm';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {IntlProvider} from 'react-intl';
import type {Order,Product} from './api';

// tsx uses the automatic JSX runtime, but Connect can use Application Kit's
// supported classic runtime. Execute that production output, not tsx's output.
const sourceDirectory=dirname(fileURLToPath(import.meta.url));
const requireFromSource=createRequire(import.meta.url);
const babel=requireFromSource('@babel/core');
function compile(file:string,source=readFileSync(join(sourceDirectory,file),'utf8')){
 const previous=process.env.BABEL_ENV;
 process.env.BABEL_ENV='production';
 try{const production=babel.transformSync(source,{
  filename:join(sourceDirectory,file),babelrc:false,configFile:false,
  presets:[[requireFromSource.resolve('@commercetools-frontend/babel-preset-mc-app'),{runtime:'classic'}]],
 }).code;
 // Module conversion happens after the official preset injects Emotion imports.
 return babel.transformSync(production,{babelrc:false,configFile:false,plugins:[requireFromSource.resolve('@babel/plugin-transform-modules-commonjs')]}).code as string;
 }finally{if(previous===undefined)delete process.env.BABEL_ENV;else process.env.BABEL_ENV=previous;}
}
function load(file:string,source?:string,api:unknown=()=>{throw new Error('Rendering must not call a Commerce API.');},context:unknown={user:null}){
 const output=compile(file,source);
 assert.match(output,/@emotion\/react/,'The regression must exercise the official classic JSX/Emotion transform.');
 assert.doesNotMatch(output,/react\/jsx-runtime/);
 const module={exports:{} as Record<string,React.ComponentType<any>>};
 const childPanels=new Set(['./inventory-panel','./price-panel','./product-operations','./wms-inventory-matrix','./oms-order-creator']);
 const requireDependency=(name:string)=>name==='./api'
  ? {useCommerceApi:()=>api,localized:(value?:Record<string,string>,locale='en')=>value?.[locale]||value?.en||value?.['zh-CN']||value?.['zh-TW']||Object.values(value||{})[0]||''}
  :name==='./hotel-management-api'?{useHotelManagementApi:()=>api}
  :childPanels.has(name)?load(`${name.slice(2)}.tsx`,undefined,api,context)
  :name==='@commercetools-frontend/application-shell-connectors'?{useApplicationContext:(select:(value:unknown)=>unknown)=>select(context),useCustomViewContext:(select:(value:unknown)=>unknown)=>select(context)}:requireFromSource(name);
 // No global React is supplied: a missing component import must fail.
 const run=new Script(`(function(require,module,exports){${output}\n})`,{filename:file}).runInNewContext({console,process,setInterval,clearInterval,crypto:globalThis.crypto,window:globalThis.window});
 run(requireDependency,module,module.exports);
 return module.exports;
}
const render=(component:React.ComponentType<any>,props:Record<string,unknown>)=>renderToStaticMarkup(
 React.createElement(IntlProvider,{locale:'en',messages:{}},React.createElement(component,props))
);
const productData={name:{en:'QA product'},masterVariant:{id:1,sku:'QA-SKU',attributes:[{name:'rwProductInfo',value:JSON.stringify({kind:'physical',fulfillment:{primaryWarehouse:'warehouse-asia',strategy:'primary-only',fallbackWarehouse:null}})}]},variants:[]};
const product:Product={id:'QA-PRODUCT',key:'QA',version:1,masterData:{current:productData,staged:productData,published:true,hasStagedChanges:false}};
const order:Order={id:'QA-ORDER',version:1,orderNumber:'QA-ORDER',lineItems:[],customLineItems:[],totalPrice:{centAmount:100,currencyCode:'USD'},paymentState:'Pending'};

test('Sales Dashboard Custom Application panel renders real classic production JSX',()=>{
 const components=load('sales-dashboard-panel.tsx',undefined,()=>Promise.resolve({results:[]}),{
  project:{key:'rosewood-shop-demorosewood-shop-demo',isUserAdminOfCurrentProject:true},
  user:{email:'admin@rosewood.test',firstName:'Global',lastName:'Admin'},
  dataFences:null,
 });
 const html=render(components.default,{});
 assert.match(html,/ROSEWOOD · B2C SALES DASHBOARD/);
 assert.match(html,/Global B2C Multi-Store Access/);
 assert.match(html,/Order Payment Filter/);
});
test('Product Operations workbench and native product panel render real classic production JSX',()=>{
 const components=load('product-operations.tsx');
 assert.match(render(components.default,{project:'qa-project'}),/Product Operations/);
 const detail=render(components.ProductOperationsDetail,{product});
 assert.match(detail,/Fulfilment Information/);assert.match(detail,/Primary Fulfilment Warehouse<\/[^>]+>.*Asia Warehouse/s);assert.match(detail,/Primary warehouse only/);assert.match(detail,/Store Information/);
});
test('OMS order information renders real classic production JSX without implying paid funds',()=>{
 const components=load('oms-presentation.tsx');
 const html=render(components.OrderInformation,{order});
 assert.match(html,/Order Information/);assert.match(html,/Pending/);assert.match(html,/Not recorded/);
 const simulated=render(components.OrderInformation,{order:{...order,custom:{fields:{rwPaymentMethod:'payme',rwPaymentStatus:'simulated-approved'}}}});
 assert.match(simulated,/PayMe \(simulated selection\)/);assert.match(simulated,/Pending/);
 assert.match(simulated,/not evidence of a payment capture/);assert.doesNotMatch(simulated,/>Paid</);
});
test('production order information labels a digital-only category without claiming delivery execution',()=>{
 const components=load('oms-presentation.tsx');
 const digitalOrder:Order={...order,lineItems:[{id:'gift',name:{en:'Gift'},quantity:1,variant:{sku:'GIFT',attributes:[{name:'rwProductInfo',value:JSON.stringify({kind:'digital'})}]}}]};
 const html=render(components.OrderInformation,{order:digitalOrder});
 assert.match(html,/Digital Delivery \(item classification\)/);assert.doesNotMatch(html,/>Completed<|>Delivered<|>Paid</);
 const mixed=render(components.OrderInformation,{order:{...digitalOrder,lineItems:[...digitalOrder.lineItems,{id:'unknown',name:{en:'Unclassified'},quantity:1,variant:{sku:'UNKNOWN'}}]}});
 assert.doesNotMatch(mixed,/Digital Delivery/);assert.match(mixed,/Not recorded/);
});
test('production rendering regression rejects the original missing React fragment import',()=>{
 for(const [file,exportName,props] of [
  ['product-operations.tsx','default',{project:'qa-project'}],
  ['oms-presentation.tsx','OrderInformation',{order}],
 ] as const){
  const source=readFileSync(join(sourceDirectory,file),'utf8').replace(/^import React,/, 'import ').replace(/^import React from 'react';\n/, '');
  const component=load(file,source)[exportName];
  assert.throws(()=>render(component,props),/React is not defined/,file);
 }
});
test('production Product Operations loads 544 products in two bounded pages, opens details and returns to the list',async()=>{
 // jsdom is already a locked dependency of official application-config.
 const configRequire=createRequire(requireFromSource.resolve('@commercetools-frontend/application-config'));
 const {JSDOM}=configRequire('jsdom');
 const dom=new JSDOM('<div id="root"></div>',{url:'https://qa.example.invalid'});
 const globals=globalThis as any;
 const previous=new Map<string,PropertyDescriptor|undefined>();
 for(const [name,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,HTMLElement:dom.window.HTMLElement,Element:dom.window.Element,getComputedStyle:dom.window.getComputedStyle,IS_REACT_ACT_ENVIRONMENT:true})){
  previous.set(name,Object.getOwnPropertyDescriptor(globals,name));Object.defineProperty(globals,name,{value,writable:true,configurable:true});
 }
 const reads:string[]=[];
 const catalog=[product,...Array.from({length:543},(_,index)=>({...product,id:`QA-PRODUCT-${String(index).padStart(4,'0')}`,key:`QA-${index}`}))];
 const inventory={id:'QA-INVENTORY',version:1,sku:'QA-SKU',quantityOnStock:10,availableQuantity:8,supplyChannel:{id:'QA-CHANNEL',obj:{key:'rw-warehouse-asia'}}};
 const api=async(path:string,options?:unknown)=>{
  assert.equal(options,undefined,'The operational product panel must only read.');reads.push(path);
  if(path.startsWith('products?')){
   const query=new URLSearchParams(path.slice('products?'.length)),limit=Number(query.get('limit'));
   assert.ok(limit>0&&limit<=500,'Product requests must stay within the platform page limit.');
   assert.equal(query.get('sort'),'id asc');
   const after=query.get('where');const cursor=after?JSON.parse(after.slice('id > '.length)):'';
   return {results:catalog.filter(row=>row.id>cursor).slice(0,limit)};
  }
  if(path.startsWith('inventory?'))return {results:[inventory]};
  if(path.startsWith('product-selections?'))return {results:[{id:'QA-CATALOG',key:'rosewood-global-shared',name:{en:'Global Catalog'},mode:'Individual'},{id:'QA-HOTEL',key:'new-hotel-selection',mode:'Individual'}]};
  if(path.startsWith('product-selections/QA-CATALOG/products'))return {results:[{product:{id:product.id}}]};
  if(path.startsWith('product-selections/QA-HOTEL/products'))return {results:[]};
  if(path.startsWith(`products/${product.id}/product-selections`))return {results:[{productSelection:{id:'QA-CATALOG',obj:{id:'QA-CATALOG',key:'rosewood-global-shared',name:{en:'Global Catalog'},mode:'Individual'}}}]};
  throw new Error(`Unexpected product-operation request: ${path}`);
 };
 const {createRoot}=requireFromSource('react-dom/client');
 const root=createRoot(dom.window.document.getElementById('root'));
 try{
  const component=load('product-operations.tsx',undefined,api).default;
  await React.act(async()=>{root.render(React.createElement(IntlProvider,{locale:'en',messages:{}},React.createElement(component,{project:'qa-project'})));});
  const text=()=>dom.window.document.body.textContent||'';
  assert.match(text(),/544 matching products/);assert.match(text(),/QA product/);assert.match(text(),/Global Catalog/);
  assert.equal(reads.filter(path=>path.startsWith('products?')).length,2,'544 products should require two complete bounded pages, not six network round trips.');
  const click=async(label:string)=>{const button=Array.from(dom.window.document.querySelectorAll('button')).find((item:any)=>item.textContent?.includes(label)) as HTMLButtonElement|undefined;assert.ok(button,`Missing button: ${label}`);await React.act(async()=>{button.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});};
  await click('View operations');
  assert.match(text(),/Fulfilment Information/);assert.match(text(),/Primary Fulfilment WarehouseAsia Warehouse/);assert.match(text(),/Fulfilment Warehouse/);assert.match(text(),/Total Available Inventory: 8/);assert.match(text(),/QA-SKU/);assert.match(text(),/Reserved Inventory/);assert.match(text(),/up to 10 seconds/);
  await click('Refresh operational information');assert.match(text(),/Total Available Inventory: 8/);
  await click('Back to product operations');assert.match(text(),/544 matching products/);
  await click('Refresh products and stock');assert.match(text(),/QA product/);
  assert.equal(reads.filter(path=>path.startsWith('products?')).length,4,'Refresh must independently reload both complete product pages.');
  assert.ok(reads.length>=10,'Both workbench and detail refresh must read their data.');
 }finally{
  await React.act(async()=>{root.unmount();});dom.window.close();
  for(const [name,descriptor] of previous)if(descriptor)Object.defineProperty(globals,name,descriptor);else delete globals[name];
 }
});
test('all TSX production modules bind React references locally',()=>{
 const files=(directory:string):string[]=>readdirSync(join(sourceDirectory,directory),{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?files(join(directory,entry.name)):entry.name.endsWith('.tsx')?[join(directory,entry.name)]:[]);
 for(const file of files('')){
  const unbound:string[]=[];
  babel.transformSync(compile(file),{babelrc:false,configFile:false,plugins:[()=>({visitor:{ReferencedIdentifier(path:any){if(path.node.name==='React'&&!path.scope.hasBinding('React'))unbound.push(file);}}})]});
  assert.deepEqual(unbound,[],`Classic JSX runtime is unbound in ${file}`);
 }
});

test('production digital recorder protects permissions, versions and uncertain writes while preserving operator audit',async()=>{
 const configRequire=createRequire(requireFromSource.resolve('@commercetools-frontend/application-config')),{JSDOM}=configRequire('jsdom');
 const dom=new JSDOM('<div id="root"></div>',{url:'https://qa.example.invalid'}),globals=globalThis as any,previous=new Map<string,PropertyDescriptor|undefined>();
 for(const [name,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,HTMLElement:dom.window.HTMLElement,Element:dom.window.Element,getComputedStyle:dom.window.getComputedStyle,IS_REACT_ACT_ENVIRONMENT:true})){
  previous.set(name,Object.getOwnPropertyDescriptor(globals,name));Object.defineProperty(globals,name,{value,writable:true,configurable:true});
 }
 const id=(n:number)=>`12345678-1234-1234-1234-${String(n).padStart(12,'0')}`;
 let liveOrder:any={id:id(1),version:1,orderState:'Open',totalPrice:{centAmount:100,currencyCode:'USD'},lineItems:[{id:id(2),quantity:1,name:{en:'Digital QA'},variant:{sku:'QA-DIGITAL'},custom:{fields:{rwFulfillmentType:'digital'}}}],customLineItems:[]};
 let document:any,posts=0,loseResponse=false;const requests:string[]=[];
 const api=async(path:string,payload?:any)=>{requests.push(path);if(payload){assert.equal(path,'custom-objects','Digital status must never write Orders, Inventory or Payments.');posts++;assert.equal(payload.version,document?.version||0);document={id:id(20),container:payload.container,key:payload.key,version:(document?.version||0)+1,createdAt:'2026-11-09T08:00:00Z',lastModifiedAt:'2026-11-09T08:00:00Z',value:structuredClone(payload.value)};if(loseResponse){loseResponse=false;throw Error('response lost');}return structuredClone(document);}if(path.startsWith('orders/'))return structuredClone(liveOrder);if(path.startsWith('custom-objects/')){if(!document)throw {statusCode:404};return structuredClone(document);}throw Error('Unexpected API '+path);};
 const context={user:{id:'mc-qa-operator'}},component=load('oms-workflows.tsx',undefined,api,context).default,{createRoot}=requireFromSource('react-dom/client'),root=createRoot(dom.window.document.getElementById('root'));
 const renderApp=async(canManage:boolean,key:string)=>{await React.act(async()=>{root.render(React.createElement(IntlProvider,{locale:'en',messages:{}},React.createElement(component,{key,order:liveOrder,canManage})));});};
 const text=()=>dom.window.document.body.textContent||'';
 const button=(label:string)=>Array.from(dom.window.document.querySelectorAll('button')).find((e:any)=>e.textContent?.includes(label)) as HTMLButtonElement;
 const click=async(label:string)=>{const e=button(label);assert.ok(e,`Missing button ${label}`);assert.equal(e.disabled,false,`${label} disabled`);await React.act(async()=>{e.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});};
 const fill=async(name:string,value:string)=>{const e=dom.window.document.querySelector(`input[name="${name}"]`) as HTMLInputElement;assert.ok(e,name);await React.act(async()=>{Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value')!.set!.call(e,value);e.dispatchEvent(new dom.window.Event('input',{bubbles:true}));});};
 const choose=async(label:string,value:string)=>{const l=Array.from(dom.window.document.querySelectorAll('label')).find((e:any)=>e.textContent?.includes(label)) as HTMLLabelElement;assert.ok(l,label);const input=dom.window.document.getElementById(l.htmlFor) as HTMLInputElement;assert.ok(input,label+' input');await React.act(async()=>{input.focus();input.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'ArrowDown',code:'ArrowDown',bubbles:true}));});const option=Array.from(dom.window.document.querySelectorAll('[role="option"]')).find((e:any)=>e.textContent===value) as HTMLElement;assert.ok(option,`Missing ${value} option`);await React.act(async()=>{option.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});};
 const preview=async(status:string)=>{await choose('Digital Status to Record',status);await choose('Recording Basis','Simulation / QA (no delivery)');await fill('digital-note','QA operator note; no message sent');await click('Review Digital Status Record');assert.match(text(),/Confirm Operation/);};
 try{
  await renderApp(false,'readonly');assert.equal(button('Review Digital Status Record').disabled,true);assert.equal(posts,0);
  context.user.id='';await renderApp(true,'anonymous');assert.match(text(),/operator identity is unavailable/);assert.equal(button('Review Digital Status Record').disabled,true);
  context.user.id='mc-qa-operator';await renderApp(true,'manager');await preview('Pending');liveOrder={...liveOrder,version:2};await click('Confirm Save');assert.equal(posts,0);assert.match(text(),/changed. Refresh and review again/);
  await click('Refresh Operations / Verify Result');await preview('Pending');await click('Confirm Save');assert.equal(posts,1);assert.equal(document.value.digitalFulfilment[0].recordedBy.userId,'mc-qa-operator');assert.match(text(),/Pending \(simulated record\)/);
  await preview('Completed');loseResponse=true;await click('Confirm Save');assert.equal(posts,2);assert.match(text(),/unconfirmed|no automatic retry/);assert.equal(button('Review Digital Status Record').disabled,true);
  await click('Refresh Operations / Verify Result');assert.equal(posts,2,'Ambiguous write recovery must read exact record, never resubmit.');assert.match(text(),/previous operation was confirmed/);assert.match(text(),/Completed \(simulated record\)/);assert.equal(document.value.digitalFulfilment.length,2);
  assert.equal(dom.window.sessionStorage.length,0);assert.equal(liveOrder.version,2,'Digital records must not change native order state/version.');assert.ok(requests.every(path=>path.startsWith('orders/')||path.startsWith('custom-objects')));
 }finally{await React.act(async()=>{root.unmount();});dom.window.close();for(const [name,descriptor]of previous)if(descriptor)Object.defineProperty(globals,name,descriptor);else delete globals[name];}
});

test('production OMS renders verified Cart reservations and clears old balances on an inaccessible refresh without writes',async()=>{
 const configRequire=createRequire(requireFromSource.resolve('@commercetools-frontend/application-config')),{JSDOM}=configRequire('jsdom');
 const dom=new JSDOM('<div id="root"></div>',{url:'https://qa.example.invalid'}),globals=globalThis as any,previous=new Map<string,PropertyDescriptor|undefined>();
 for(const [name,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,HTMLElement:dom.window.HTMLElement,Element:dom.window.Element,getComputedStyle:dom.window.getComputedStyle,IS_REACT_ACT_ENVIRONMENT:true})){
  previous.set(name,Object.getOwnPropertyDescriptor(globals,name));Object.defineProperty(globals,name,{value,writable:true,configurable:true});
 }
 const id=(n:number)=>`12345678-1234-1234-1234-${String(n).padStart(12,'0')}`;
 const line={id:id(2),key:'QA-RESERVATION-LINE',quantity:2,name:{en:'Reservation QA'},variant:{sku:'QA-RESERVATION'},supplyChannel:{id:id(3),obj:{key:'rw-warehouse-asia'}}};
 const native:Order={id:id(1),version:1,cart:{typeId:'cart',id:id(4)},totalPrice:{centAmount:200,currencyCode:'USD'},lineItems:[line],customLineItems:[]};
 const cart:any={id:id(4),version:2,cartState:'Ordered',lineItems:[{...line,reservation:{id:id(5),typeId:'reservation',obj:{id:id(5),version:1,quantity:2,state:'Created',expiresAt:'2099-11-09T08:15:00Z',owner:{id:id(4),typeId:'cart'},lineItemId:id(2),inventoryEntry:{id:id(6),typeId:'inventory-entry',obj:{id:id(6),sku:'QA-RESERVATION',supplyChannel:line.supplyChannel}}}}}]};
 let denyCart=false;const paths:string[]=[];
 const api=async(path:string,payload?:unknown)=>{assert.equal(payload,undefined,'Reservation inspection must never write.');paths.push(path);if(path.startsWith('orders/'))return structuredClone(native);if(path.startsWith('custom-objects/'))throw {statusCode:404};if(path.startsWith(`carts/${cart.id}?`)){if(denyCart)throw {statusCode:403};return structuredClone(cart);}throw Error('Unexpected request '+path);};
 const component=load('oms-workflows.tsx',undefined,api,{user:null}).default,{createRoot}=requireFromSource('react-dom/client'),root=createRoot(dom.window.document.getElementById('root'));
 const text=()=>dom.window.document.body.textContent||'';
 const refresh=async()=>{const button=Array.from(dom.window.document.querySelectorAll('button')).find((e:any)=>e.textContent?.includes('Refresh Operations / Verify Result')) as HTMLButtonElement;assert.ok(button);assert.equal(button.disabled,false);await React.act(async()=>{button.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});};
 try{
  await React.act(async()=>{root.render(React.createElement(IntlProvider,{locale:'en',messages:{}},React.createElement(component,{order:native,canManage:false})));});
  assert.match(text(),/Native Quantity: 2 · Active Reserved: 2 · Committed: 0/);assert.match(text(),/Asia Warehouse/);assert.match(text(),new RegExp(cart.id));
  cart.lineItems[0].reservation.obj.expiresAt='2020-01-01T00:00:00Z';await refresh();assert.match(text(),/Expiry processing/);assert.match(text(),/Active Reserved: Unknown/);
  cart.lineItems[0].reservation.obj.state='Committed';await refresh();assert.match(text(),/Native Quantity: 2 · Active Reserved: 0 · Committed: 2/);assert.match(text(),/not an active hold/);
  denyCart=true;await refresh();assert.match(text(),/could not be read/);assert.match(text(),/Native Quantity: Unknown · Active Reserved: Unknown/);assert.doesNotMatch(text(),/Active Reserved: 2/);
  assert.equal(paths.filter(path=>path.startsWith('carts/')).length,4,'One bounded source-Cart GET per refresh.');assert.ok(paths.filter(path=>path.startsWith('carts/')).every(path=>path.endsWith('?expand=lineItems[*].reservation.inventoryEntry.supplyChannel')));
 }finally{await React.act(async()=>{root.unmount();});dom.window.close();for(const [name,descriptor]of previous)if(descriptor)Object.defineProperty(globals,name,descriptor);else delete globals[name];}
});

test('production pricing enforces permissions, review, version checks and ambiguous-write recovery before staged saves',async()=>{
 const configRequire=createRequire(requireFromSource.resolve('@commercetools-frontend/application-config')),{JSDOM}=configRequire('jsdom');
 const dom=new JSDOM('<div id="root"></div>',{url:'https://qa.example.invalid'}),globals=globalThis as any,previous=new Map<string,PropertyDescriptor|undefined>();
 for(const [name,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,HTMLElement:dom.window.HTMLElement,Element:dom.window.Element,getComputedStyle:dom.window.getComputedStyle,IS_REACT_ACT_ENVIRONMENT:true})){
  previous.set(name,Object.getOwnPropertyDescriptor(globals,name));Object.defineProperty(globals,name,{value,writable:true,configurable:true});
 }
 const price={id:'QA-PRICE',value:{type:'centPrecision',currencyCode:'HKD',fractionDigits:2,centAmount:1234},country:'HK',channel:{id:'QA-CHANNEL'}};
 const data={...productData,masterVariant:{...productData.masterVariant,prices:[price]}};
 let live:Product={...product,version:1,priceMode:'Embedded',masterData:{current:structuredClone(data),staged:structuredClone(data),published:true,hasStagedChanges:false}},posts=0,loseResponse=false;
 const api=async(path:string,payload?:any)=>{
  assert.equal(path,`products/${product.id}`);
  if(payload){
   posts++;assert.equal(payload.version,live.version);assert.equal(payload.actions.length,1);const action=payload.actions[0];assert.equal(action.action,'changePrice');assert.equal(action.staged,true);assert.equal(action.priceId,price.id);assert.deepEqual(action.price.channel,{typeId:'channel',id:'QA-CHANNEL'});assert.equal(action.price.country,'HK');
   live={...live,version:live.version+1,masterData:{...live.masterData,hasStagedChanges:true,staged:{...live.masterData.staged,masterVariant:{...live.masterData.staged.masterVariant,prices:[{...price,...action.price,value:{...action.price.value,fractionDigits:2}}]}}}};
   if(loseResponse){loseResponse=false;throw Error('response lost');}
  }
  return structuredClone(live);
 };
 const Component=load('price-panel.tsx',undefined,api).default,{createRoot}=requireFromSource('react-dom/client'),root=createRoot(dom.window.document.getElementById('root'));
 function Harness({canManage}:{canManage:boolean}){const [model,setModel]=React.useState(live),[busy,setBusy]=React.useState(false);return React.createElement(Component,{product:model,canManage,disabled:busy,nativeUrl:'https://qa.example.invalid/product',onChanged:setModel,onBusyChange:setBusy});}
 const text=()=>dom.window.document.body.textContent||'';
 const button=(label:string)=>Array.from(dom.window.document.querySelectorAll('button')).find((e:any)=>e.textContent?.includes(label)) as HTMLButtonElement;
 const click=async(label:string)=>{const e=button(label);assert.ok(e,`Missing ${label}`);assert.equal(e.disabled,false);await React.act(async()=>{e.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});};
 const fill=async(value:string)=>{const e=dom.window.document.querySelector('input[name="price-amount"]') as HTMLInputElement;assert.ok(e);await React.act(async()=>{Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value')!.set!.call(e,value);e.dispatchEvent(new dom.window.Event('input',{bubbles:true}));});};
 const renderApp=async(canManage:boolean,key:string)=>{await React.act(async()=>{root.render(React.createElement(IntlProvider,{locale:'en',messages:{}},React.createElement(Harness,{key,canManage})));});};
 try{
  await renderApp(false,'read-only');assert.equal(button('Edit amount').disabled,true);assert.equal(posts,0);
  await renderApp(true,'manager');await click('Edit amount');await fill('19.99');await click('Review price change');assert.match(text(),/12.34 → 19.99 HKD/);live={...live,version:2};await click('Confirm staged price');assert.equal(posts,0);assert.match(text(),/changed after your review/);
  await click('Refresh prices / Verify result');await click('Edit amount');await fill('19.99');await click('Review price change');await click('Confirm staged price');assert.equal(posts,1);assert.match(text(),/Price saved to staged product data/);assert.equal(live.masterData.current.masterVariant.prices![0].value!.centAmount,1234);
  await click('Edit amount');await fill('20.99');await click('Review price change');loseResponse=true;await click('Confirm staged price');assert.equal(posts,2);assert.match(text(),/no automatic retry/);assert.equal(button('Review price change').disabled,true);
  await click('Refresh prices / Verify result');assert.equal(posts,2);assert.match(text(),/20.99/);assert.equal(live.masterData.current.masterVariant.prices![0].value!.centAmount,1234);
 }finally{await React.act(async()=>{root.unmount();});dom.window.close();for(const [name,descriptor]of previous)if(descriptor)Object.defineProperty(globals,name,descriptor);else delete globals[name];}
});

test('production HK HotelManagement and InventoryPanel enforce Step 6 3-warehouse WMS reconciliation and Step 7 Global Admin read-only HK stock lock',async()=>{
 const configRequire=createRequire(requireFromSource.resolve('@commercetools-frontend/application-config')),{JSDOM}=configRequire('jsdom');
 const dom=new JSDOM('<div id="root"></div>',{url:'https://qa.example.invalid'}),globals=globalThis as any,previous=new Map<string,PropertyDescriptor|undefined>();
 for(const [name,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,HTMLElement:dom.window.HTMLElement,Element:dom.window.Element,getComputedStyle:dom.window.getComputedStyle,IS_REACT_ACT_ENVIRONMENT:true})){
  previous.set(name,Object.getOwnPropertyDescriptor(globals,name));Object.defineProperty(globals,name,{value,writable:true,configurable:true});
 }
 const hotelMgmt=load('hotel-management.tsx',undefined,()=>Promise.resolve({userId:'hk-admin',project:'rosewood-shop-demorosewood-shop-demo',stores:['rosewood-hk'],actions:['read','local-product-manage','inventory-adjust'],newLocalSkuPrefix:'PROP-HK-',distributionChannels:['dist-hk'],editableSupplyChannels:['ch-hotel-hk']}));
 const staticHotelHtml=render(hotelMgmt.default,{});
 assert.match(staticHotelHtml,/Rosewood Hong Kong · Property Catalog/);
 assert.match(staticHotelHtml,/commercetools OOTB-First Mode/);

 const asiaEntryUuid='11111111-1111-1111-1111-111111111111';
 const euEntryUuid='22222222-2222-2222-2222-222222222222';
 const usEntryUuid='33333333-3333-3333-3333-333333333333';
 const rowsById:Record<string,any>={
  [asiaEntryUuid]:{id:asiaEntryUuid,version:1,sku:'RW-GLB-CANDLE-001',quantityOnStock:8,availableQuantity:8,supplyChannel:{id:'ch-asia',obj:{key:'rw-warehouse-asia'}}},
  [euEntryUuid]:{id:euEntryUuid,version:1,sku:'RW-GLB-CANDLE-001',quantityOnStock:14,availableQuantity:14,supplyChannel:{id:'ch-eu',obj:{key:'rw-warehouse-eu'}}},
  [usEntryUuid]:{id:usEntryUuid,version:1,sku:'RW-GLB-CANDLE-001',quantityOnStock:20,availableQuantity:20,supplyChannel:{id:'ch-us',obj:{key:'rw-warehouse-us'}}},
  'inv-hk':{id:'inv-hk',version:2,sku:'PROP-HK-COCKTAIL-006',quantityOnStock:18,availableQuantity:18,supplyChannel:{id:'ch-hk',obj:{key:'rw-hotel-hk'}}},
 };
 const api=async(path:string,payload?:any)=>{
  if(payload&&path.startsWith('inventory/')){
   const id=path.split('/')[1].split('?')[0];
   rowsById[id]={...rowsById[id],version:rowsById[id].version+1,quantityOnStock:payload.actions[0].quantity,availableQuantity:payload.actions[0].quantity};
   return structuredClone(rowsById[id]);
  }
  if(path.startsWith('inventory?')){
   return {results:path.includes('PROP-HK-COCKTAIL-006')?[structuredClone(rowsById['inv-hk'])]:[structuredClone(rowsById[asiaEntryUuid]),structuredClone(rowsById[euEntryUuid]),structuredClone(rowsById[usEntryUuid])]};
  }
  if(path.startsWith('inventory/')){
   const id=path.split('/')[1].split('?')[0];
   return structuredClone(rowsById[id]);
  }
  throw Error('Unexpected inventory request '+path);
 };
 const InventoryPanel=load('inventory-panel.tsx',undefined,api).default,{createRoot}=requireFromSource('react-dom/client'),root=createRoot(dom.window.document.getElementById('root'));
 const text=()=>dom.window.document.body.textContent||'';
 try{
  await React.act(async()=>{root.render(React.createElement(IntlProvider,{locale:'en',messages:{}},React.createElement(InventoryPanel,{key:'candle',sku:'RW-GLB-CANDLE-001',canManage:true,isGlobalAdmin:true,lockRegionalToWms:true,roleLabel:'Global Admin'})));});
  assert.match(text(),/Active Inventory Governance Role:/);
  assert.match(text(),/Global Admin/);
  assert.match(text(),/Total On-Hand Stock/);
  assert.match(text(),/Managed via WMS Regional Sync/);
  assert.doesNotMatch(text(),/[\u4e00-\u9fff]/);
  const refreshBtn=Array.from(dom.window.document.querySelectorAll('button')).find((b:any)=>b.textContent?.includes('Refresh Latest Inventory (WMS Sync)')) as HTMLButtonElement;
  assert.ok(refreshBtn&&!refreshBtn.disabled);
  await React.act(async()=>{refreshBtn.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});
  assert.match(text(),/WMS Regional Sync Completed/);
  assert.match(text(),/rw-warehouse-asia: 8 → 12 \(WMS: 12\)/);
  assert.match(text(),/rw-warehouse-eu: 14 → 16 \(WMS: 16\)/);
  assert.match(text(),/rw-warehouse-us: 20 → 24 \(WMS: 24\)/);
  assert.match(text(),/✓ Matched/);

  // Native single-entry Custom View screen (entryId mode): Reset baseline then 1-click refresh all 3 regional warehouses
  const resetBtn=Array.from(dom.window.document.querySelectorAll('button')).find((b:any)=>b.textContent?.includes('Reset Regional Demo Baseline')) as HTMLButtonElement;
  assert.ok(resetBtn&&!resetBtn.disabled);
  await React.act(async()=>{resetBtn.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});
  assert.equal(rowsById[asiaEntryUuid].quantityOnStock,8);
  assert.equal(rowsById[euEntryUuid].quantityOnStock,14);
  assert.equal(rowsById[usEntryUuid].quantityOnStock,20);

  await React.act(async()=>{root.render(React.createElement(IntlProvider,{locale:'en',messages:{}},React.createElement(InventoryPanel,{key:'candle-entry',entryId:asiaEntryUuid,canManage:true,isGlobalAdmin:false,editableChannelKeys:['rw-hotel-london'],lockRegionalToWms:true,roleLabel:'Property Admin (rosewood-london)'})));});
  const entryRefreshBtn=Array.from(dom.window.document.querySelectorAll('button')).find((b:any)=>b.textContent?.includes('Refresh Latest Inventory (WMS Sync)')) as HTMLButtonElement;
  assert.ok(entryRefreshBtn&&!entryRefreshBtn.disabled);
  await React.act(async()=>{entryRefreshBtn.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});
  assert.match(text(),/rw-warehouse-asia: 8 → 12 \(WMS: 12\)/);
  assert.match(text(),/rw-warehouse-eu: 14 → 16 \(WMS: 16\)/);
  assert.match(text(),/rw-warehouse-us: 20 → 24 \(WMS: 24\)/);

  // Side-by-side role visibility & write governance check strictly scoped to the active SKU (never leaking unrelated SKUs)
  const step5Btn=Array.from(dom.window.document.querySelectorAll('button')).find((b:any)=>b.textContent?.includes('Compare Role Visibility & Governance')) as HTMLButtonElement;
  assert.ok(step5Btn&&!step5Btn.disabled);
  await React.act(async()=>{step5Btn.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});
  assert.match(text(),/Purpose — Role Visibility & Write Governance Check \(RW-GLB-CANDLE-001\)/);
  assert.doesNotMatch(text(),/PROP-HK-COCKTAIL-006/,'Pool comparison for RW-GLB-CANDLE-001 must not display another product SKU');

  await React.act(async()=>{root.render(React.createElement(IntlProvider,{locale:'en',messages:{}},React.createElement(InventoryPanel,{key:'cocktail-switch',sku:'PROP-HK-COCKTAIL-006',canManage:true,isGlobalAdmin:false,editableChannelKeys:['rw-hotel-hk'],lockRegionalToWms:true,roleLabel:'HK Property Admin (rosewood-hk)'})));});
  assert.match(text(),/Active Inventory Governance Role:/);
  assert.match(text(),/HK Property Admin \(rosewood-hk\)/);
  const adjustBtn=Array.from(dom.window.document.querySelectorAll('button')).find((b:any)=>b.textContent==='Adjust Stock') as HTMLButtonElement|undefined;
  assert.ok(adjustBtn&&!adjustBtn.disabled,'HK Property Admin must be able to adjust rw-hotel-hk stock');
  await React.act(async()=>{adjustBtn!.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});
  assert.ok(dom.window.document.querySelector('input[name="quantity"]'),'Adjustment form opens for HK Property Admin');

  // Switching the same mounted panel to Global Admin must auto-close the open edit form and lock rw-hotel-hk read-only
  await React.act(async()=>{root.render(React.createElement(IntlProvider,{locale:'en',messages:{}},React.createElement(InventoryPanel,{key:'cocktail-switch',sku:'PROP-HK-COCKTAIL-006',canManage:true,isGlobalAdmin:true,lockRegionalToWms:true,roleLabel:'Global Admin'})));});
  assert.equal(dom.window.document.querySelector('input[name="quantity"]'),null,'Open edit form must close immediately when switching to Global Admin');
  assert.match(text(),/Read-only \(Hotel local stock — Global Admin view only\)/);
  assert.equal(Array.from(dom.window.document.querySelectorAll('button')).some((b:any)=>b.textContent==='Adjust Stock'),false);
 }finally{await React.act(async()=>{root.unmount();});dom.window.close();for(const [name,descriptor]of previous)if(descriptor)Object.defineProperty(globals,name,descriptor);else delete globals[name];}
});

test('production ProductPanel enforces 003/004/005/006/007/008 origin-aware RBAC, curated opt-in without product write, B2B price panel visibility, and perishable quota governance',async()=>{
 const configRequire=createRequire(requireFromSource.resolve('@commercetools-frontend/application-config')),{JSDOM}=configRequire('jsdom');
 const dom=new JSDOM('<div id="root"></div>',{url:'https://qa.example.invalid'}),globals=globalThis as any,previous=new Map<string,PropertyDescriptor|undefined>();
 for(const [name,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,HTMLElement:dom.window.HTMLElement,Element:dom.window.Element,getComputedStyle:dom.window.getComputedStyle,IS_REACT_ACT_ENVIRONMENT:true})){
  previous.set(name,Object.getOwnPropertyDescriptor(globals,name));Object.defineProperty(globals,name,{value,writable:true,configurable:true});
 }
 const globalData={
  name:{en:'Rosewood Signature Candle'},description:{en:'Global scented candle'},slug:{en:'rosewood-signature-candle'},
  masterVariant:{
   id:1,sku:'RW-GLB-CANDLE-001',images:[{url:'https://example.test/candle.jpg'}],
   prices:[{id:'p-glb',value:{type:'centPrecision',currencyCode:'HKD',fractionDigits:2,centAmount:78000},country:'HK',channel:{id:'ch-dist-glb'}}],
   attributes:[{name:'productOrigin',value:{key:'global'}},{name:'eligibleFulfilmentMethods',value:[{key:'HomeDelivery'},{key:'ClickAndCollect'}]}],
  },
  variants:[],
 };
 const globalProduct:Product={id:'prod-glb',key:'rw-global-candle',version:3,priceMode:'Embedded',productType:{id:'pt-gen',obj:{key:'rw-general-merchandise'}},masterData:{current:structuredClone(globalData),staged:structuredClone(globalData),published:true,hasStagedChanges:false}};
 const hkPerishableData={
  name:{en:'Butterfly Patisserie Tart'},description:{en:'Fresh HK daily tart'},slug:{en:'butterfly-patisserie-tart'},
  masterVariant:{
   id:1,sku:'PROP-HK-TART-007',images:[{url:'https://example.test/tart.jpg'}],
   prices:[{id:'p-hk',value:{type:'centPrecision',currencyCode:'HKD',fractionDigits:2,centAmount:38000},country:'HK',channel:{id:'ch-dist-hk'}}],
   attributes:[{name:'productOrigin',value:'property'},{name:'ownerStoreKey',value:'rosewood-hk'},{name:'productQuota',value:20},{name:'eligibleFulfilmentMethods',value:['ClickAndCollect']}],
  },
  variants:[],
 };
 const hkPerishable:Product={id:'prod-hk-tart',key:'rw-hk-tart',version:2,priceMode:'Embedded',productType:{id:'pt-perish',obj:{key:'rw-perishable'}},masterData:{current:structuredClone(hkPerishableData),staged:structuredClone(hkPerishableData),published:true,hasStagedChanges:false}};
 const selectionWrites:any[]=[];let productWrites=0;
 const api=async(path:string,payload?:any)=>{
  if(payload){
   if(path==='product-selections/key=rosewood-hk-curated'){selectionWrites.push(JSON.parse(JSON.stringify(payload)));return {id:'sel-hk-curated',version:5,key:'rosewood-hk-curated'};}
   productWrites++;throw Error('Unexpected product write '+path);
  }
  if(path==='products/prod-glb')return structuredClone(globalProduct);
  if(path==='products/prod-hk-tart')return structuredClone(hkPerishable);
  if(path==='product-selections/key=rosewood-hk-curated')return {id:'sel-hk-curated',version:4,key:'rosewood-hk-curated'};
  if(path.startsWith('products/prod-glb/product-selections')||path.startsWith('products/prod-hk-tart/product-selections'))return {results:[]};
  if(path.startsWith('inventory?'))return {results:[]};
  if(path.startsWith('product-discounts?'))return {results:[{id:'disc-candle',key:'rw-candle-launch-promo',name:{en:'Signature Candle Launch Promotion'},predicate:'sku = "RW-GLB-CANDLE-001" and customerGroup.id is not defined',isActive:true,value:{type:'absolute',money:[{currencyCode:'USD',centAmount:1000},{currencyCode:'HKD',centAmount:8000}]}}]};
  if(path.startsWith('custom-objects/rw-perishable-quota-ledger/'))throw {statusCode:404};
  throw Error('Unexpected ProductPanel request '+path);
 };
 const ProductPanel=load('product-panel.tsx',undefined,api).default,{createRoot}=requireFromSource('react-dom/client'),root=createRoot(dom.window.document.getElementById('root'));
 const text=()=>dom.window.document.body.textContent||'';
 const button=(label:string)=>Array.from(dom.window.document.querySelectorAll('button')).find((b:any)=>b.textContent?.includes(label)) as HTMLButtonElement|undefined;
 const hkPolicy={isGlobalAdmin:false,activeStoreKey:'rosewood-hk',activeRoleView:'hk-property' as const,editableChannelKeys:['rw-hotel-hk'],lockRegionalToWms:true,roleLabel:'HK Property Admin (rosewood-hk)'};
 const glbPolicy={isGlobalAdmin:true,activeStoreKey:null,activeRoleView:'global' as const,lockRegionalToWms:true,roleLabel:'Global Admin'};
 try{
  // 0. OperatorRoleSwitcher renders wrap-safe accessible segmented pills with aria-pressed
  const Shared=load('shared.tsx');
  const switcherHtml=render(Shared.OperatorRoleSwitcher,{policy:{...hkPolicy,canSwitchRoleView:true},onSelectRole:()=>{}});
  assert.match(switcherHtml,/Role Governance View/);
  assert.match(switcherHtml,/aria-pressed="true"/);
  assert.doesNotMatch(switcherHtml,/[\u4e00-\u9fff]/);

  // 1. HK Property Admin on Global Product: strictly read-only content/price/publish, no B2B editor, CAN toggle rosewood-hk-curated
  await React.act(async()=>{root.render(React.createElement(IntlProvider,{locale:'en',messages:{}},React.createElement(ProductPanel,{key:'hk-on-glb',id:'prod-glb',nativeUrl:'https://mc.example.invalid/proj/products/prod-glb',canManage:true,canEditPrices:true,canPublish:true,mode:'all',inventoryPolicy:hkPolicy})));});
  assert.match(text(),/Read-only governance mode/);
  assert.match(text(),/General Merchandise/);
  assert.doesNotMatch(text(),/pt-gen/);
  assert.doesNotMatch(text(),/[\u4e00-\u9fff]/);
  const heroImg=dom.window.document.querySelector('img[src="https://example.test/candle.jpg"]');
  assert.ok(heroImg,'Product Hero Card must render actual thumbnail <img> instead of raw URL text');
  assert.equal(button('Edit Staged Details & SKU Fulfilment Methods'),undefined);
  assert.equal(button('Manage B2B Property Prices'),undefined);
  assert.equal(button('Edit amount')?.disabled,true);
  assert.equal(button('Review Publication')?.disabled,true);
  const curateBtn=button('Include in Curated Selection (rosewood-hk-curated)');
  assert.ok(curateBtn&&!curateBtn.disabled);
  await React.act(async()=>{curateBtn!.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});
  assert.equal(productWrites,0,'Curated selection opt-in must never mutate Product master data');
  assert.equal(selectionWrites.length,1);
  assert.deepEqual(selectionWrites[0].actions[0],{action:'addProduct',product:{typeId:'product',id:'prod-glb'},variantSelection:{type:'includeOnly',skus:['RW-GLB-CANDLE-001']}});
  const promoBtn=button('Inspect Active Promotions');
  assert.ok(promoBtn&&!promoBtn.disabled);
  await React.act(async()=>{promoBtn!.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});
  assert.match(text(),/Signature Candle Launch Promotion/);
  assert.match(text(),/rw-candle-launch-promo/);
  assert.match(text(),/Read-Only \(Global Promotion\)/);

  // 2. Global Admin on Global Product: full master/fulfilment edit, B2B property price button, B2C price edit (even when host only grants canManage)
  await React.act(async()=>{root.render(React.createElement(IntlProvider,{locale:'en',messages:{}},React.createElement(ProductPanel,{key:'glb-on-glb',id:'prod-glb',nativeUrl:'https://mc.example.invalid/proj/products/prod-glb',canManage:true,canEditPrices:false,canPublish:false,mode:'all',inventoryPolicy:glbPolicy})));});
  assert.match(text(),/Regional Warehouses \(Asia \/ EU \/ US\)/);
  assert.doesNotMatch(text(),/Primary Fulfilment Routing:\s*Not configured/);
  assert.ok(button('Edit Staged Details & SKU Fulfilment Methods'));
  assert.ok(button('Manage B2B Property Prices'));
  assert.equal(button('Edit amount')?.disabled,false);

  // 3. HK Property Admin vs Global Admin on HK Local Perishable
  await React.act(async()=>{root.render(React.createElement(IntlProvider,{locale:'en',messages:{}},React.createElement(ProductPanel,{key:'hk-on-tart',id:'prod-hk-tart',nativeUrl:'https://mc.example.invalid/proj/products/prod-hk-tart',canManage:true,canEditPrices:true,canPublish:true,mode:'all',inventoryPolicy:hkPolicy})));});
  assert.ok(button('Edit Staged Details & SKU Fulfilment Methods'));
  assert.match(text(),/Perishables Product Quota Governance/);
  assert.match(text(),/Perishables \(Daily Quota\)/);
  assert.ok(button('Update Daily Quota'));

  await React.act(async()=>{root.render(React.createElement(IntlProvider,{locale:'en',messages:{}},React.createElement(ProductPanel,{key:'glb-on-tart',id:'prod-hk-tart',nativeUrl:'https://mc.example.invalid/proj/products/prod-hk-tart',canManage:true,canEditPrices:true,canPublish:true,mode:'all',inventoryPolicy:glbPolicy})));});
  assert.match(text(),/Property-exclusive boundary: This local product belongs to rosewood-hk/);
  assert.equal(button('Edit Staged Details & SKU Fulfilment Methods'),undefined);
  assert.equal(button('Update Daily Quota'),undefined);
 }finally{await React.act(async()=>{root.unmount();});dom.window.close();for(const [name,descriptor]of previous)if(descriptor)Object.defineProperty(globals,name,descriptor);else delete globals[name];}
});

test('production OMS Delivery Orders table allows Regional WMS Preparing Shipment milestone selection and initial Braze Email Delivered callback',async()=>{
 const configRequire=createRequire(requireFromSource.resolve('@commercetools-frontend/application-config')),{JSDOM}=configRequire('jsdom');
 const dom=new JSDOM('<div id="root"></div>',{url:'https://qa.example.invalid'}),globals=globalThis as any,previous=new Map<string,PropertyDescriptor|undefined>();
 for(const [name,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,HTMLElement:dom.window.HTMLElement,Element:dom.window.Element,getComputedStyle:dom.window.getComputedStyle,IS_REACT_ACT_ENVIRONMENT:true})){
  previous.set(name,Object.getOwnPropertyDescriptor(globals,name));Object.defineProperty(globals,name,{value,writable:true,configurable:true});
 }
 const id=(n:number)=>`12345678-1234-4234-8234-${String(n).padStart(12,'0')}`;
 let liveOrder:any={id:id(1),version:1,orderState:'Confirmed',shipmentState:'Pending',totalPrice:{centAmount:51000,currencyCode:'USD'},lineItems:[{id:id(2),quantity:1,name:{en:'Sports tank'},variant:{sku:'RW-GLB-TANK-003'},supplyChannel:{id:id(3),obj:{key:'rw-warehouse-eu'}}}],customLineItems:[]};
 let doc:any={
  id:id(9),container:'rw-mc-oms-operations',key:id(1),version:1,
  value:{
   schemaVersion:1,orderId:id(1),allocations:[],returns:[],refunds:[],
   deliveryOrders:[
    {id:id(10),code:'DO-102',fulfilmentMethod:'HomeDelivery',fulfilmentActor:'wms',warehouseOrLocation:'rw-warehouse-eu',status:'Created',items:[{lineItemId:id(2),sku:'RW-GLB-TANK-003',quantity:1}],updatedAt:'2026-12-23T00:00:00.000Z',updatedBy:'commercetools',orderVersionObserved:1},
    {id:id(11),code:'DO-103',fulfilmentMethod:'DigitalDelivery',fulfilmentActor:'digital',warehouseOrLocation:'givex-braze',status:'Email Requested',items:[{lineItemId:id(2),sku:'RW-GLB-EGIFT-004',quantity:1}],updatedAt:'2026-12-23T00:00:00.000Z',updatedBy:'commercetools',orderVersionObserved:1},
   ],
  },
 };
 const api=async(path:string,payload?:any)=>{
  if(payload&&path==='custom-objects'){
   doc={...doc,version:doc.version+1,value:structuredClone(payload.value)};
   return structuredClone(doc);
  }
  if(payload&&path.startsWith('orders/')){
   liveOrder={...liveOrder,version:liveOrder.version+1};
   return structuredClone(liveOrder);
  }
  if(path.startsWith('orders/'))return structuredClone(liveOrder);
  if(path.startsWith('custom-objects/'))return structuredClone(doc);
  throw Error('Unexpected request '+path);
 };
 const context={user:{id:'mc-global-admin'},project:{isUserAdminOfCurrentProject:true}};
 const component=load('oms-workflows.tsx',undefined,api,context).default,{createRoot}=requireFromSource('react-dom/client'),root=createRoot(dom.window.document.getElementById('root'));
 const text=()=>dom.window.document.body.textContent||'';
 const button=(label:string)=>Array.from(dom.window.document.querySelectorAll('button')).find((b:any)=>b.textContent?.includes(label)) as HTMLButtonElement|undefined;
 try{
  await React.act(async()=>{root.render(React.createElement(IntlProvider,{locale:'en',messages:{}},React.createElement(component,{order:liveOrder,canManage:true})));});
  assert.match(text(),/Items \/ SKUs/);
  assert.match(text(),/Sports tank/);
  assert.match(text(),/RW-GLB-TANK-003/);
  assert.match(text(),/Step 1\/8/);
  assert.match(text(),/Split Delivery Orders/);

  // Reallocate DO-102 from rw-warehouse-eu to rw-warehouse-asia before preparation begins (Req 005 locked customer order total)
  const reallocSelect=dom.window.document.querySelector('select[aria-label="Reallocate warehouse for DO-102"]') as HTMLSelectElement;
  assert.ok(reallocSelect,'Expected warehouse reallocation select for DO-102');
  await React.act(async()=>{reallocSelect.value='rw-warehouse-asia';reallocSelect.dispatchEvent(new dom.window.Event('change',{bubbles:true}));});
  const reallocBtn=button('Reallocate Warehouse');
  assert.ok(reallocBtn&&!reallocBtn.disabled);
  await React.act(async()=>{reallocBtn!.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});
  await React.act(async()=>{button('Confirm Save')!.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});
  assert.equal(doc.value.deliveryOrders[0].warehouseOrLocation,'rw-warehouse-asia');
  assert.equal(doc.value.deliveryOrders[0].reassignedFromWarehouse,'rw-warehouse-eu');
  assert.match(text(),/Reallocated from rw-warehouse-eu · Customer Total Locked/);

  const select=dom.window.document.querySelector('select[aria-label="WMS target status for DO-102"]') as HTMLSelectElement;
  assert.ok(select,'Expected WMS milestone select for DO-102');
  await React.act(async()=>{select.value='Preparing Shipment';select.dispatchEvent(new dom.window.Event('change',{bubbles:true}));});
  const wmsBtn=button('WMS → Preparing Shipment');
  assert.ok(wmsBtn&&!wmsBtn.disabled);
  await React.act(async()=>{wmsBtn!.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});
  await React.act(async()=>{button('Confirm Save')!.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});
  assert.equal(doc.value.deliveryOrders[0].status,'Preparing Shipment');

  const brazeBtn=button('Braze → Email Delivered');
  assert.ok(brazeBtn&&!brazeBtn.disabled);
  await React.act(async()=>{brazeBtn!.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});
  await React.act(async()=>{button('Confirm Save')!.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});
  assert.equal(doc.value.deliveryOrders[1].status,'Email Delivered');
  assert.equal(doc.value.deliveryOrders[1].resendCount,undefined);
  assert.match(text(),/Derived Order Status: Partially Fulfilled/);
  assert.match(text(),/Step Audit Trail/);
  assert.match(text(),/by Global Admin \(mc-global-admin\)|by WMS|by Braze/);
 }finally{await React.act(async()=>{root.unmount();});dom.window.close();for(const [name,descriptor]of previous)if(descriptor)Object.defineProperty(globals,name,descriptor);else delete globals[name];}
});

test('WMS Inventory Matrix and OMS Assisted Order Creator compile and render under production classic JSX runtime',()=>{
 const wmsMatrix:any=load('wms-inventory-matrix.tsx',undefined,()=>Promise.resolve({results:[]}));
 const dataset=wmsMatrix.buildWmsInventoryDataset(
  [product],
  [
   {id:'inv-1',version:1,sku:'QA-SKU',quantityOnStock:12,availableQuantity:10,supplyChannel:{id:'ch-us',obj:{key:'rw-warehouse-us'}}},
   {id:'inv-2',version:1,sku:'QA-SKU',quantityOnStock:6,availableQuantity:6,supplyChannel:{id:'ch-hk',obj:{key:'rw-hotel-hk'}}},
  ],
  [{id:'pt-1',key:'rw-general-merchandise',name:'General Merchandise'}]
 );
 assert.equal(dataset.matrixRows.length,1);
 assert.equal(dataset.matrixRows[0].productName,'QA product');
 assert.equal(dataset.matrixRows[0].totalAvailable,16);
 assert.equal(dataset.channels.length,2);

 const omsCreator=load('oms-order-creator.tsx',undefined,()=>Promise.resolve({results:[]}),{user:{id:'qa-staff',email:'qa@rosewood.test',firstName:'QA',lastName:'Staff'}});
 const html=render(omsCreator.default,{
  canManage:true,
  inventoryPolicy:{isGlobalAdmin:false,activeStoreKey:'rosewood-hk',activeRoleView:'hk-property',editableChannelKeys:['rw-hotel-hk'],lockRegionalToWms:true,roleLabel:'HK Property Admin'},
  onOrderCreated:()=>{},
 });
 assert.match(html,/Assisted Order Creation · Store Assortment Catalog/);
 assert.match(html,/Filter by Category/);
 assert.doesNotMatch(html,/[\u4e00-\u9fff]/);
});

test('ProductPanel with ?storeKey=rosewood-hk auto-loads Store Tailoring, pre-fills Global copy, publishes dual resources, and exposes Bulk Upload tab',async()=>{
 const configRequire=createRequire(requireFromSource.resolve('@commercetools-frontend/application-config'));
 const {JSDOM}=configRequire('jsdom');
 const dom=new JSDOM('<div id="root"></div>',{url:'https://mc.example.invalid'});
 const globals=globalThis as any;
 const previous=new Map<string,PropertyDescriptor|undefined>();
 for(const [name,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,HTMLElement:dom.window.HTMLElement,Element:dom.window.Element,getComputedStyle:dom.window.getComputedStyle,IS_REACT_ACT_ENVIRONMENT:true})){
  previous.set(name,Object.getOwnPropertyDescriptor(globals,name));Object.defineProperty(globals,name,{value,writable:true,configurable:true});
 }
 let candleProd:Product={
  id:'b863ecde-9db9-4582-87d2-4d00e08ad306',key:'rw-046524',version:36,priceMode:'Embedded',productType:{id:'pt-shop',obj:{key:'rw-shop'}},
  masterData:{
   published:true,hasStagedChanges:true,
   current:{name:{en:'Bois Cachemire Signature Candle'},description:{en:'Global candle copy'},masterVariant:{id:1,sku:'rw-046524',images:[{url:'https://example.test/c.jpg'}],prices:[{id:'p-usd',value:{type:'centPrecision',currencyCode:'USD',centAmount:12000}}]},variants:[]},
   staged:{name:{en:'Bois Cachemire Signature Candle','zh-CN':'Bois Cachemire Signature Candle','zh-TW':'Bois Cachemire Signature Candle'},description:{en:'Global candle copy'},masterVariant:{id:1,sku:'rw-046524',images:[{url:'https://example.test/c.jpg'}],prices:[{id:'p-usd',value:{type:'centPrecision',currencyCode:'USD',centAmount:12000}},{id:'p-hkd',value:{type:'centPrecision',currencyCode:'HKD',centAmount:93600},country:'HK'}]},variants:[]},
  },
 };
 let hkTailoring:any={
  id:'1e1c1b45-a930-4fdd-aa33-e30ac5aa222b',version:1,store:{key:'rosewood-hk'},published:false,hasStagedChanges:true,
  current:{},
  staged:{name:{'zh-TW':'Bois Cachemire HK Tailored'},description:{'zh-TW':'HK tailored description'}},
 };
 const tailoringCalls:any[]=[];const productPublishes:any[]=[];
 const api=async(path:string,payload?:any)=>{
  if(payload){
   if(path===`in-store/key=rosewood-hk/products/${candleProd.id}/product-tailoring`){
    tailoringCalls.push(payload);
    const setNameAct=payload.actions.find((a:any)=>a.action==='setName');
    const isPub=payload.actions.some((a:any)=>a.action==='publish');
    if(setNameAct)hkTailoring.staged.name=setNameAct.name;
    if(isPub){hkTailoring.current=structuredClone(hkTailoring.staged);hkTailoring.published=true;hkTailoring.hasStagedChanges=false;}
    hkTailoring.version+=1;
    return structuredClone(hkTailoring);
   }
   if(path===`products/${candleProd.id}`){
    productPublishes.push(payload);
    candleProd={...candleProd,version:candleProd.version+1,masterData:{...candleProd.masterData,current:structuredClone(candleProd.masterData.staged),hasStagedChanges:false,published:true}};
    return structuredClone(candleProd);
   }
   throw Error('Unexpected write '+path);
  }
  if(path===`products/${candleProd.id}`)return structuredClone(candleProd);
  if(path.startsWith('in-store/key=rosewood-hk/product-tailoring?'))return {results:[structuredClone(hkTailoring)]};
  if(path.startsWith(`products/${candleProd.id}/product-selections`))return {results:[]};
  if(path.startsWith('inventory?'))return {results:[]};
  throw Error('Unexpected GET '+path);
 };
 const ProductPanel=load('product-panel.tsx',undefined,api).default,{createRoot}=requireFromSource('react-dom/client'),root=createRoot(dom.window.document.getElementById('root'));
 const text=()=>dom.window.document.body.textContent||'';
 const button=(label:string)=>Array.from(dom.window.document.querySelectorAll('button')).find((b:any)=>b.textContent?.includes(label)) as HTMLButtonElement|undefined;
 const glbPolicy={isGlobalAdmin:true,activeStoreKey:null,activeRoleView:'global' as const,lockRegionalToWms:true,roleLabel:'Global Admin'};
 try{
  await React.act(async()=>{root.render(React.createElement(IntlProvider,{locale:'en',messages:{}},React.createElement(ProductPanel,{
   id:candleProd.id,hostStoreKey:'rosewood-hk',nativeUrl:`https://mc.example.invalid/proj/products/${candleProd.id}?storeKey=rosewood-hk`,
   canManage:true,canEditPrices:true,canPublish:true,mode:'all',inventoryPolicy:glbPolicy,
  })));});
  assert.doesNotMatch(text(),/[\u4e00-\u9fff]/);
  assert.match(text(),/Modified · Unpublished Store Tailoring/);
  assert.match(text(),/Default Global Copy Ready to Pre-fill/);
  assert.match(text(),/Bois Cachemire HK Tailored/);

  // 1-click Copy Global Info to Store & Publish pre-fills blank EN/ZH-CN from Global while preserving ZH-TW override
  const copyBtn=button('Copy Global Info to Store & Publish (rosewood-hk)');
  assert.ok(copyBtn&&!copyBtn.disabled);
  await React.act(async()=>{copyBtn!.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});
  assert.equal(tailoringCalls.length,1);
  assert.equal(tailoringCalls[0].actions[0].name.en,'Bois Cachemire Signature Candle');
  assert.equal(tailoringCalls[0].actions[0].name['zh-TW'],'Bois Cachemire HK Tailored');
  assert.match(text(),/Store Tailoring Published/);

  // Bulk Upload tab is directly accessible inside ProductPanel Custom View
  const bulkTab=button('Bulk Upload / Update (.xlsx)');
  assert.ok(bulkTab);
  await React.act(async()=>{bulkTab!.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));});
  assert.match(text(),/Bulk Product Upload & Store Tailoring Upsert/);
 }finally{await React.act(async()=>{root.unmount();});dom.window.close();for(const [name,descriptor]of previous)if(descriptor)Object.defineProperty(globals,name,descriptor);else delete globals[name];}
});
