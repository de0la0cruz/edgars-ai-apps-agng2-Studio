import http from 'node:http';
import {need} from './contracts.mjs';
// Literal loopback only: no DNS, redirects, proxy, retry, pull, chat or generate API.
export function localRequest(endpoint,route,body,timeoutMs=15000){
 need(endpoint==='http://127.0.0.1:11434','LOOPBACK_REQUIRED');need(['/api/embed','/api/ps','/api/version'].includes(route),'ENDPOINT_FORBIDDEN');
 need(Number.isInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=30000,'HTTP_TIMEOUT');
 const raw=body===null?null:Buffer.from(JSON.stringify(body));need(!raw||raw.length<=128*1024,'HTTP_INPUT_BOUND');
 return new Promise((resolve,reject)=>{let size=0;const chunks=[];const req=http.request({hostname:'127.0.0.1',port:11434,path:route,method:raw?'POST':'GET',agent:false,headers:raw?{'Content-Type':'application/json','Content-Length':raw.length}:{}},res=>{res.on('data',b=>{size+=b.length;if(size>8*1024*1024){res.destroy();req.destroy(Error('RESPONSE_BOUND'));}else chunks.push(b);});res.on('end',()=>resolve({status:res.statusCode,bytes:Buffer.concat(chunks)}));res.on('error',()=>reject(Error('LOCAL_RESPONSE_FAILED')));});
 const timer=setTimeout(()=>req.destroy(Error('LOCAL_TIMEOUT')),timeoutMs);req.on('close',()=>clearTimeout(timer));req.on('error',()=>reject(Error('LOCAL_REQUEST_FAILED')));req.end(raw);
 });
}
