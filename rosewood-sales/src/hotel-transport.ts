export function managementRequest(origin:string|undefined,path:string){
  if(!origin||new URL(origin).protocol!=='https:'||new URL(origin).origin!==origin)throw Error('Configure the HTTPS development management API.');
  if(!/^\/v1\/(context|wms\/refresh-inventory|stores\/[A-Za-z0-9_-]+\/(assortment\/[A-Za-z0-9_-]+|local-products(\/[A-Za-z0-9_-]+)?|(products|inventory)\/[A-Za-z0-9_-]+(\/(price|publish|adjust|publication-review))?))$/.test(path))throw Error('Unsupported hotel management request.');
  return {uri:origin+path,audiencePolicy:'forward-url-full-path' as const,includeUserPermissions:true};
}
