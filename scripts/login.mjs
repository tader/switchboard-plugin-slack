import {setupProvider} from "./lib/provider.js";
import {createInterface} from "node:readline";
const provider=setupProvider({dataDir:process.argv[2],settings:{}});
const jobs=new Map();
async function run(input,signal){
  const {operation,mode,config,credentials,pending}=input;
  const method=provider.services[0].authMethods.find(m=>m.id===mode);
  if(!method||method.unavailable)throw Error("Unavailable");
  const connection=credentials?{methodId:mode,credentials}:undefined;
  if(operation==="connect")return method.connect({config,connection});
  if(operation==="poll")return method.poll({pending});
  if(operation==="provide")return method.credentialProvider.provide(connection,{forceAuthentication:input.force,signal});
  if(operation==="revoke")return method.revoke(connection);
  throw Error("Invalid operation");
}
const lines=createInterface({input:process.stdin});
const send=m=>process.stdout.write(JSON.stringify(m)+"\n");
lines.on("line",line=>{
  const {id,input,cancel}=JSON.parse(line);
  if(cancel)return jobs.get(id)?.abort();
  const controller=new AbortController();
  jobs.set(id,controller);
  run(input,controller.signal).then(result=>send({id,ok:true,result}),()=>send({id,ok:false})).finally(()=>jobs.delete(id));
});
lines.on("close",()=>provider.dispose());
