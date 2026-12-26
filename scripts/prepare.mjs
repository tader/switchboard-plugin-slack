import {createHash} from 'node:crypto';
import {copyFile,mkdir,readdir,readFile,realpath,rm,writeFile,cp,lstat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function digest(dir) {
  const records=[];
  async function visit(prefix) {
    for(const name of (await readdir(join(dir,prefix))).sort()) {
      const key=prefix+name,file=join(dir,key);
      const stat=await lstat(file);
      if(stat.isDirectory()){await visit(key+'/');continue;}
      if(!stat.isFile() || stat.nlink!==1)throw Error('Use regular files only.');
      records.push([key,sha(await readFile(file))]);
    }
  }
  await visit('');
  return sha(JSON.stringify(records));
}
export async function provision(destination,user,plugin,...actions) {
  if(!user || !['slack','slack-authentication'].includes(plugin))throw Error('Provide a fresh directory, owner ID, plugin and approved actions.');
  const root=resolve(import.meta.dirname,'../plugins',plugin);
  const manifest=JSON.parse(await readFile(join(root,'plugin.json')));
  const allowed=manifest.permissions.optional.map(o=>o.feature);
  if(!actions.length || actions.some(a=>!allowed.includes(a)))throw Error('Choose from '+allowed.join(', '));
  if(new Set(actions).size!==actions.length)throw Error('Choose each action only once.');
  if(plugin==='slack'&&!actions.some(a=>['source','oauth'].includes(a)))throw Error('Choose at least one sign-in method.');
  const repository='tader/switchboard-plugin-slack';
  await mkdir(destination,{mode:0o700});
  const directory=await realpath(destination);
  try{
    await cp(join(root,'lib'),join(directory,'lib'),{recursive:true});
    await copyFile(join(import.meta.dirname,plugin==='slack'?'messages.mjs':'login.mjs'),join(directory,'entry.mjs'));
    await writeFile(join(directory,'package.json'),'{"type":"module"}');
    return {user,plugin,source:repository+'/plugins/'+plugin,name:plugin,repository,
      directory,sha256:await digest(directory),actions:['read',...actions],allowUnrestrictedProcess:true};
  }catch(error){await rm(directory,{recursive:true,force:true});throw error;}
}
if(import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(await provision(...process.argv.slice(2)),null,2));
