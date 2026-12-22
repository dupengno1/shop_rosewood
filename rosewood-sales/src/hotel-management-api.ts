import {useCallback} from 'react';
import {useApplicationContext} from '@commercetools-frontend/application-shell-connectors';
import {useAsyncDispatch,actions} from '@commercetools-frontend/sdk';
import {managementRequest} from './hotel-transport';

export function useHotelManagementApi(){
  const dispatch=useAsyncDispatch();
  const origin=useApplicationContext(context=>(context.environment as {managementApiUrl?:string}).managementApiUrl);
  return useCallback(async<T,>(path:string,body?:unknown):Promise<T>=>{
    const request=managementRequest(origin,path);
    // MC creates the signed exchange token; no user/Store role header or secret.
    return await dispatch(body===undefined?actions.forwardTo.get(request):actions.forwardTo.post({...request,payload:body})) as T;
  },[dispatch,origin]);
}
