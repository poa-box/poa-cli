// Real ephemeral loopback HTTP fixture: no network outside the test machine.
import { createServer } from 'node:http';
export async function loopback(t,handler){
  const server=createServer((req,res)=>Promise.resolve().then(()=>handler(req,res)).catch(error=>{
    if(!res.headersSent)res.writeHead(500);
    res.end();server.fixtureError=error;
  }));
  const sockets=new Set();server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(async()=>{for(const socket of sockets)socket.destroy();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));if(server.fixtureError)throw server.fixtureError;});
  return {server,endpoint:'http://127.0.0.1:'+server.address().port+'/v1/chat/completions'};
}
export async function readBody(req){let body='';for await(const chunk of req)body+=chunk.toString();return body;}
export function json(res,value,status=200){res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value));}
