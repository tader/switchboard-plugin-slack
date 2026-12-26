import {readFileSync,writeFileSync} from "node:fs";
import assert from "node:assert/strict";
import {READ_SCOPES,WRITE_SCOPES} from "../plugins/slack/lib/auth.js";
import {openapi,operations} from "../plugins/slack/lib/operations.js";
import {METHODS} from "../plugins/slack/lib/client.js";

const shared={provider:"slack-authentication",consumer:"slack",origin:"https://slack.com",identity:"/api/auth.test",
  cookie:"d",tenantField:"team_id",userField:"user_id",botField:"bot_id"};
const read=["auth.test","users.info","users.list","users.conversations","conversations.info","conversations.history",
  "conversations.replies","search.messages","chat.getPermalink"];
const write=["conversations.open","chat.postMessage","chat.update","chat.delete","reactions.add","reactions.remove","conversations.mark"];
assert.deepEqual(new Set([...read,...write,"rtm.connect"]),METHODS);
const path=method=>"/api/"+method;
const client={preview:{path:"/capabilities",field:"nativeUnreadCoverage",maxBytes:32},
  readPosts:operations.filter(o=>o.method==="POST"&&!o.write).map(o=>o.path),
  authorize:"/oauth/v2_user/authorize",token:"/api/oauth.v2.user.access",read:read.map(path),write:write.map(path),
  readScopes:READ_SCOPES,writeScopes:WRITE_SCOPES,userSocket:path("rtm.connect"),appSocket:path("apps.connections.open"),
  appEvents:path("apps.event.authorizations.list"),socketOrigin:"https://app.slack.com"};
const save=(file,data)=>{
  if(process.argv.includes("--write"))writeFileSync(file,JSON.stringify(data,null,2)+"\n");
  else assert.deepEqual(JSON.parse(readFileSync(file)),JSON.parse(JSON.stringify(data)));
};
for(const id of [shared.provider,shared.consumer]){
  const app=id===shared.consumer;
  const file="plugins/"+id+"/plugin.json";
  const {name,version,description,icon}=JSON.parse(readFileSync(file));
  const program={type:"program",name:id,repository:"tader/switchboard-plugin-slack",background:true};
  const choices=app?{
    source:"Use a Slack Authentication session from this device or a direct peer for the selected account.",
    oauth:"Sign in with the Slack user OAuth application and let Switchboard refresh tokens.",
    write:"Send, edit and delete messages, open conversations, react and mark conversations read.",
    stream:"Subscribe to public Slack WebSockets with your web session or the configured app token."
  }:{
    browser:"Sign in and renew with a dedicated browser. It can reach the internet and local addresses.",
    desktop:"Import and renew a session from Slack desktop files and its macOS Keychain item."
  };
  save(file,{id,name,version,description,icon,main:"isolated.js",...(app?{apiReference:"openapi.json"}:{}),
    permissions:{version:1,required:[{...program,actions:["read"],authority:app?{...shared,client}:shared}],
      optional:Object.entries(choices).map(([feature,reason])=>({feature,reason,grants:[{...program,actions:[feature]}]}))}});
}
save("plugins/slack/openapi.json",openapi);
