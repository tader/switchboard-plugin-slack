import {createInterface} from "node:readline";
import {randomUUID} from "node:crypto";
import {AsyncLocalStorage} from "node:async_hooks";
import {SlackClient} from "./lib/client.js";
import {SlackService} from "./lib/service.js";
import {createMessaging} from "./lib/messaging.js";
import {SocketMode} from "./lib/socket-mode.js";
import {WebSessionWatch} from "./lib/web-session-watch.js";
import {operations} from "./lib/operations.js";
import {validate} from "./lib/validate.js";
import {fail,publicError} from "./lib/errors.js";

const jobs=new Map(),storage=new AsyncLocalStorage();
const send=m=>process.stdout.write(JSON.stringify(m)+"\n");
function rpc(payload){
  const task=storage.getStore();
  const request=randomUUID();
  return new Promise((resolve,reject)=>{
    task.controller.signal.throwIfAborted();
    task.pending.set(request,{resolve,reject});
    send({id:task.id,request,rpc:payload});
  });
}
async function fetcher(url,options){
  const parsed=new URL(url);
  if(parsed.origin!=="https://slack.com"||parsed.search||options.method!=="POST")throw Error("Invalid route");
  const response=await rpc({type:"post",path:parsed.pathname,contentType:options.headers["content-type"],body:String(options.body)});
  return new Response(response.text,{status:response.status,headers:response.retry?{"retry-after":response.retry}:{}});
}
function createSocket(url){
  const socket=new EventTarget();
  storage.getStore().socket=socket;
  const error=()=>socket.dispatchEvent(new Event("error"));
  socket.readyState=1;
  socket.send=data=>{void rpc({type:"send",data}).catch(error);};
  socket.close=()=>{socket.readyState=3;};
  void rpc({type:"socket",url}).catch(error);
  return socket;
}
const root=process.argv[2];
const client=new SlackClient(fetcher,true);
const service=new SlackService(client,root);
const contracts=createMessaging(root,async (input,ctx)=>{
  const {appId}=storage.getStore();
  const watcher=appId?new SocketMode({socketMode:true,socketAppId:appId},{fetcher,createSocket}):new WebSessionWatch(client,{createSocket});
  if(appId)watcher.configured=()=>true;
  try{return await watcher.watch(input,ctx);}finally{await watcher.dispose();}
});
async function request(input,connection,signal) {
  try {
    const url=new URL(input.path,'https://local.invalid');
    const op=operations.find(o=>o.method===(input.method==='HEAD'?'GET':input.method) &&
      o.path===(url.pathname==='/'?'/status':url.pathname));
    if(!op) throw fail('not_found',404);
    if(op.write && connection.config.access!=='write') throw fail('permission_denied',403);
    if([...url.searchParams.keys()].some(k=>url.searchParams.getAll(k).length!==1)) throw fail('invalid_input');
    let body;
    if(op.method==='GET') body=validate(Object.fromEntries(url.searchParams),op.input,true);
    else {
      try {body=JSON.parse(input.body);} catch {throw fail('invalid_json');}
      body=validate(body,op.input);
    }

    signal.throwIfAborted();
    return {status:200,body:await service.invoke(op,body,connection,signal)};
  } catch(error) {
    return {status:Number.isInteger(error.status) && error.status>=400 && error.status<600?error.status:500,
      body:{error:publicError(error)}};
  }
}

async function invoke(input,task){
  const {operation,connection,args}=input;
  const {signal}=task.controller;
  if(operation==="request")return request(input,connection,signal);
  const ctx={connection,signal,idempotencyKey:args?.idempotencyKey,
    request:async ({method,url,body})=>{
      const result=await request({method,path:url,body},connection,signal);
      return Response.json(result.body,{status:result.status});
    },
    publish:batch=>new Promise((resolve,reject)=>{
      signal.throwIfAborted();
      task.resolve=resolve;task.reject=reject;
      send({id:task.id,batch});
    })};
  if(operation==="watch")return contracts.watch({checkpoint:input.checkpoint},ctx);
  if(operation==="contract"){
    if(args.action==="collect")return contracts.collect(args,ctx);
    if(!contracts.available(connection).includes(args.operation))throw fail("permission_denied",403);
    return contracts.operations[args.operation].invoke(args.input,ctx);
  }
  throw fail("invalid_input");
}
const lines=createInterface({input:process.stdin});
function stop(task){
  task.controller.abort();
  task.reject?.(Error("Cancelled"));
  for(const job of task.pending.values())job.reject(Error("Cancelled"));
  jobs.delete(task.id);
}
lines.on("line",line=>{
  const {id,input,ack,cancel,request,answer,failed,event}=JSON.parse(line);
  const old=jobs.get(id);
  if(!input){
    if(!old)return;
    if(cancel)return stop(old);
    if(ack)return old.resolve?.();
    if(event)return storage.run(old,()=>old.socket?.dispatchEvent(event.type==="message"?
      new MessageEvent("message",{data:event.data}):new Event(event.type)));
    const job=old.pending.get(request);
    old.pending.delete(request);
    return failed?job?.reject(Error("Unavailable")):job?.resolve(answer);
  }
  const task={id,controller:new AbortController(),pending:new Map(),appId:input.appId};
  jobs.set(id,task);
  storage.run(task,()=>invoke(input,task)).then(result=>send({id,ok:true,result}),()=>send({id,ok:false})).finally(()=>stop(task));
});
lines.on("close",()=>{for(const task of jobs.values())stop(task);});
