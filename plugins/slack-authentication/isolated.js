export default function describe(_ctx,args){
  if(args.action!=="describe") throw Error("Unsupported operation");
  return {name:"Slack Authentication"};
}
