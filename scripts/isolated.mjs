import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,writeFileSync,cpSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {provision} from './prepare.mjs';

const root=mkdtempSync(join(tmpdir(),'slack-test-'));
process.env.SWITCHBOARD_DATA_DIR=root;
process.env.SWITCHBOARD_SHARED_CONTRACTS='1';
process.env.SWITCHBOARD_WATCH_PLUGINS='false';
const file=name=>pathToFileURL(resolve(process.env.SWITCHBOARD_ROOT,'server',name+'.ts')).href;
const load=name=>import(file(name));
const network=await load('plugins/sandbox/network');
let closed=false,opened=false;
class Socket extends EventEmitter{
  constructor(url,options){
    super();opened=true;
    assert.equal(url.href,'wss://sample.slack.com/synthetic');
    assert.equal(options.followRedirects,false);
    setImmediate(()=>this.emit('message',JSON.stringify({type:'hello',connection_info:{app_id:'A123456'}})));
  }
  terminate(){closed=true;}
}
const ws=pathToFileURL(createRequire(file('db')).resolve('ws').replace(/index.js$/,'wrapper.mjs')).href;
mock.module(ws,{exports:{default:Socket,WebSocket:Socket,WebSocketServer:Socket}});
const api=[];
mock.module(file('plugins/sandbox/network'),{exports:{...network,publicSocketLookup:async ()=>()=>{},approvedRequest:async (...args)=>{
  const [,url,,,body]=args;
  api.push([url,args[10]]);
  if(url==='https://slack.com/api/oauth.v2.user.access'){
    assert.match(body,/grant_type=/);
    return Response.json({ok:true,token_type:'user',access_token:'synthetic-rotated',refresh_token:'next'});
  }
  if(url==='https://slack.com/api/apps.connections.open'){
    assert.equal(args[10].authorization,'Bearer synthetic-app');
    return Response.json({ok:true,url:'wss://sample.slack.com/synthetic'});
  }
  assert.equal(url,'https://slack.com/api/auth.test');
  return Response.json({ok:true,team_id:'T123456',user_id:'U123456'});
}}});
const db=await load('db');
const {initKey,encrypt,decrypt}=await load('crypto');
initKey();db.initDb();
const {approve,isolatedPackage,saveDecision}=await load('plugins/sandbox/approval');
const {isolatedInstance,localDispatch}=await load('plugins/sandbox/instance');
const {bridgeOwners}=await load('plugins/sandbox/program-bridge');
const {connectionStamp,protectSettings}=await load('plugins/upgrade-settings');
const {inspectHost}=await load('plugins/migrate-host');
const {hostFields}=await load('plugins/sandbox/host-api');
const owner='local-user',credentials={teamId:'T123456',userId:'U123456',accessToken:'synthetic',refreshToken:'old',clientId:'client',scope:'channels:read,chat:write'};
const policy=join(root,'isolated-private','plugin-resources.json');
const account={id:'T123456:U123456',label:'Sample'};
const active=[],authorities=[];
try{
  db.run('INSERT INTO users(id,username,created_at) VALUES(?,?,1)',owner,owner);
  for(const id of ['slack-authentication','slack']){
    const app=id==='slack',key=id;
    const dir=join(root,'plugins',id);
    cpSync('plugins/'+id,dir,{recursive:true});
    const manifest=JSON.parse(readFileSync(join(dir,'plugin.json')));
    const actions=app?['oauth','stream','write','source']:['browser'];
    const decision=await provision(join(root,id),owner,id,...actions);
    const source={type:'github',repo:decision.repository,path:'plugins/'+id,commit:'b'.repeat(40)};
    const pkg=isolatedPackage(dir,manifest,source);
    saveDecision(id,approve(pkg,'admin',actions));
    authorities.push(decision);
    writeFileSync(policy,JSON.stringify({authorities}));
    const loadPlugin=()=>isolatedInstance({id,manifest,dir,source,enabled:true},undefined,undefined,'secret','client',true,undefined,'A123456','synthetic-app');
    const plugin=await loadPlugin();
    active.push(plugin);
    const service=plugin.services[0];
    const method=service.authMethods.at(-1);
    const mode=app?'oauth':'browser';
    const args={config:app?{access:'write'}:{workspaceUrl:'https://test.slack.com/'},callbackUrl:'https://example.invalid/',state:'test'};
    bridgeOwners.set(args,'another-user');
    await assert.rejects(method.connect(args));
    bridgeOwners.set(args,owner);
    if(!app){
      assert.equal(service.authMethods.length,1);
      await assert.rejects(method.connect(args));
    }else{
      const result=await method.connect(args);
      assert.match(result.redirect,/^https:\/\/slack\.com\/oauth/);
      assert(!result.redirect.includes('secret'));
      const finish=await method.callback({pending:result.pending,params:{code:'synthetic',state:'test'}});
      assert.equal(finish.account.id,account.id);
    }
    const previous={...source,commit:'a'.repeat(40)};
    const creds=app?credentials:{profile:randomUUID(),selected:{url:args.config.workspaceUrl},
      bundle:{teamId:credentials.teamId,userId:credentials.userId,kind:'web',accessToken:'synthetic'}};
    db.run(`INSERT INTO connections(id,user_id,service_id,method_id,name,account_id,config_enc,credentials_enc,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,1,1)`,key,owner,id,mode,key,account.id,encrypt(args.config),encrypt(creds));
    const read=()=>db.one('SELECT * FROM connections WHERE id=?',key);
    const old=read();
    if(app){
      const linked={...credentials,kind:'web',cookie:'synthetic',userAgent:'test'};
      db.run(`INSERT INTO connections(id,user_id,service_id,method_id,name,account_id,config_enc,credentials_enc,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,1,1)`,'linked',owner,id,'authentication-source','linked',account.id,
        encrypt({access:'read',authenticationSource:'slack-authentication'}),encrypt(linked));
    }
    const stamps=db.all('SELECT * FROM connections WHERE service_id=?',id).map(connectionStamp);
    const settings=protectSettings({manifest:{id,version:'1.0.0',name:manifest.name},source:previous},
      {manifest,source},app?encrypt({clientId:'client',clientSecret:'secret',socketMode:true,socketAppId:'A123456',socketAppToken:'synthetic'}):null,stamps);
    db.run('INSERT INTO plugins(id,source,settings_enc) VALUES(?,?,?)',id,JSON.stringify(source),settings);
    const authority={digest:pkg.digest,method:mode,mode,sha256:decision.sha256,...(app?{access:'write'}:{})};
    const pin={id,repo:source.repo,path:source.path,from:previous.commit,to:source.commit,permissions:manifest.permissions,authority};
    await assert.rejects(inspectHost({...pin,authority:{...authority,sha256:'f'.repeat(64)}},key));
    const review=await inspectHost(pin,key);
    db.db.exec('BEGIN IMMEDIATE');
    try{await inspectHost(pin,key,review.review);db.db.exec('COMMIT');}
    finally{if(db.db.isTransaction)db.db.exec('ROLLBACK');}
    const row=read(),saved=decrypt(row.credentials_enc);
    assert.deepEqual(saved.session.credentials,creds);
    assert.equal(saved.recovery.credentials,old.credentials_enc);
    assert.equal(row.method_id,method.id);
    if(!app)continue;
    const linkedPin={...pin,authority:{...authority,mode:'source',reference:'authenticationSource',method:'authentication-source',access:'read'}};
    await assert.rejects(inspectHost({...linkedPin,authority:{...linkedPin.authority,access:'write'}},'linked'));
    const linkedReview=await inspectHost(linkedPin,'linked');
    db.db.exec('BEGIN IMMEDIATE');
    try{await inspectHost(linkedPin,'linked',linkedReview.review);db.db.exec('COMMIT');}
    finally{if(db.db.isTransaction)db.db.exec('ROLLBACK');}
    const linked=decrypt(db.one('SELECT credentials_enc FROM connections WHERE id=?','linked').credentials_enc);
    assert.equal(linked.session.ref,'slack-authentication');
    assert.equal(linked.session.credentials.cookie,'synthetic');
    const stored=decrypt(db.one('SELECT settings_enc FROM plugins WHERE id=?',id).settings_enc);
    assert.deepEqual(hostFields({id,source,manifest}).map(f=>stored[f.key]),['client','secret',true,'A123456','synthetic']);
    const conn={id:key,serviceId:id,methodId:row.method_id,credentials:saved,config:args.config,account};
    let rotated;
    await method.authorize({url:new URL('https://isolated.invalid/status')},conn,{force:true,persistCredentials:c=>{rotated=c;}});
    assert.equal(rotated.session.credentials.refreshToken,'next');
    assert.equal(rotated.recovery.credentials,old.credentials_enc);
    const dispatch=localDispatch.get(service);
    const call=(path,verb='GET',values=args.config)=>dispatch(new URL('https://isolated.invalid'+path),verb,AbortSignal.timeout(10000),
      {connection:key,user:owner,session:saved.session,values});
    assert.equal((await (await call('/capabilities')).json()).canWrite,true);
    const response=await call('/status');
    assert.equal((await response.json()).ready,true);
    assert.equal(api.at(-1)[1].authorization,'Bearer synthetic');
    await assert.rejects(call('/messages','POST',{access:'read'}));
    const signal=AbortSignal.timeout(6000);
    const ctx={connection:conn,signal,checkAccess:async()=>{}};
    const collected=await service.contracts.collect({},ctx);
    assert.equal(collected.events[0].event.type,'invalidated');
    await assert.rejects(service.contracts.watch({},ctx));
    const cancel=new AbortController();
    let received=false;
    await assert.rejects(service.contracts.watch({},{...ctx,signal:AbortSignal.any([signal,cancel.signal]),
      connection:{...conn,config:{...args.config,events:true}},
      publish:async batch=>{if(opened){received=batch.events.length>0;cancel.abort();}}}));
    assert(received && closed);
    writeFileSync(policy,JSON.stringify({authorities:[]}));
    await assert.rejects(call('/status'));
  }
  console.log('Isolated login choices, settings, session migration, token rotation, API, collection, live events, policy withdrawal passed.');
}finally{
  for(const plugin of active)await plugin.dispose();
  db.db.close();
  rmSync(root,{recursive:true,force:true});
}
