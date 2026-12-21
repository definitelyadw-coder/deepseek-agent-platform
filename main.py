from __future__ import annotations
import asyncio, json, os, sqlite3, time, uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any
import httpx
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

ROOT=Path(__file__).parent
DATA=Path(os.getenv('DATA_DIR','./data')); DATA.mkdir(parents=True,exist_ok=True)
DB=DATA/'agent.sqlite3'
def conn():
 c=sqlite3.connect(DB); c.row_factory=sqlite3.Row; return c
def init():
 with conn() as c:
  c.executescript('''CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY,v TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,ts REAL,kind TEXT,text TEXT);
  CREATE TABLE IF NOT EXISTS checkpoints(id INTEGER PRIMARY KEY,ts REAL,state TEXT);''')
  c.execute("INSERT OR IGNORE INTO settings VALUES('config',?)",(json.dumps({'base_url':os.getenv('DEEPSEEK_BASE_URL','https://api.deepseek.com'),'model':os.getenv('DEEPSEEK_MODEL','deepseek-chat'),'token_budget':20000,'max_runtime':3600,'request_interval':3,'max_retries':2,'headless':True,'persistent':False}),))
class Hub:
 def __init__(self): self.clients=set()
 async def send(self,data):
  for w in list(self.clients):
   try: await w.send_json(data)
   except: self.clients.discard(w)
hub=Hub()
state={'status':'Stopped','task':'','action':'Idle','started':None,'tokens':0,'calls':0,'errors':[],'completed':[],'pending':[],'checkpoint':None}
runner=None; stop_event=asyncio.Event(); pause_event=asyncio.Event(); pause_event.set()
def config():
 with conn() as c: return json.loads(c.execute("SELECT v FROM settings WHERE k='config'").fetchone()[0])
def event(kind,text):
 with conn() as c: c.execute('INSERT INTO events(ts,kind,text) VALUES(?,?,?)',(time.time(),kind,text))
async def publish():
 await hub.send({'type':'snapshot','state':snapshot()})
def snapshot():
 s=dict(state); s['runtime']=int(time.time()-s['started']) if s['started'] else 0
 with conn() as c: s['events']=[dict(r) for r in c.execute('SELECT * FROM events ORDER BY id DESC LIMIT 80')]; row=c.execute('SELECT ts,state FROM checkpoints ORDER BY id DESC LIMIT 1').fetchone(); s['checkpoint']=row['ts'] if row else None
 return s
async def save_checkpoint():
 with conn() as c: c.execute('INSERT INTO checkpoints(ts,state) VALUES(?,?)',(time.time(),json.dumps(state)))
 await publish()
async def log(kind,text): event(kind,text); await publish()
async def deepseek(messages):
 cfg=config(); key=os.getenv('DEEPSEEK_API_KEY') or cfg.get('api_key')
 if not key: raise RuntimeError('Set a DeepSeek API key in Settings or DEEPSEEK_API_KEY.')
 url=cfg['base_url'].rstrip('/')+'/chat/completions'
 async with httpx.AsyncClient(timeout=90) as client:
  r=await client.post(url,headers={'Authorization':'Bearer '+key},json={'model':cfg['model'],'messages':messages,'temperature':0.2})
  if r.status_code>=400: raise RuntimeError(f'API HTTP {r.status_code}: {r.text[:300]}')
  data=r.json(); return data['choices'][0]['message']['content'],data.get('usage',{}).get('total_tokens',0)
async def loop(objective):
 state.update(status='Running',task=objective,action='Planning',started=time.time(),tokens=0,calls=0,completed=[],pending=[]); await log('start','Agent started: '+objective); await save_checkpoint()
 history=[{'role':'system','content':'You are a cautious autonomous research agent. Work only on the user objective. Do not bypass access controls, CAPTCHAs, paywalls, or perform destructive/unauthorized actions. No browser tool is configured in this basic runtime; use your knowledge and clearly label web claims as unverified. Respond with concise operational progress, then a final report when sufficient. Never reveal hidden chain of thought; provide brief decision summaries.'},{'role':'user','content':objective}]
 cfg=config(); started=time.time()
 try:
  while not stop_event.is_set():
   await pause_event.wait()
   if stop_event.is_set(): break
   if state['tokens']>=int(cfg.get('token_budget',20000)): raise RuntimeError('Configured token budget exhausted.')
   if time.time()-started>=int(cfg.get('max_runtime',3600)): raise RuntimeError('Configured runtime limit reached.')
   state['action']='Calling DeepSeek'; await publish()
   answer,tokens=await deepseek(history); state['tokens']+=tokens; state['calls']+=1
   history.append({'role':'assistant','content':answer}); state['completed'].append(answer[:500]); await log('result',answer[:1200]); await save_checkpoint()
   # One request per run is deliberate; avoid uncontrolled autonomous loops without tools.
   break
  state['status']='Stopped' if stop_event.is_set() else 'Completed'; state['action']='Stopped' if stop_event.is_set() else 'Finished'; await save_checkpoint()
 except Exception as e:
  state['status']='Error'; state['action']='Interrupted: '+str(e); state['errors'].append(str(e)); await log('error',str(e)); await save_checkpoint()

@asynccontextmanager
async def lifespan(app):
 init(); yield
app=FastAPI(title='Local Agent Control Center',lifespan=lifespan)
app.mount('/static',StaticFiles(directory=ROOT/'static'),name='static')
@app.get('/',response_class=HTMLResponse)
def index(): return (ROOT/'static/index.html').read_text()
@app.get('/api/state')
def get_state(): return snapshot()
@app.get('/api/settings')
def get_settings():
 x=config(); x.pop('api_key',None); x['key_saved']=bool(os.getenv('DEEPSEEK_API_KEY') or config().get('api_key')); return x
class Settings(BaseModel):
 base_url:str|None=None; model:str|None=None; api_key:str|None=None; remove_key:bool=False; token_budget:int|None=None; max_runtime:int|None=None; request_interval:int|None=None; max_retries:int|None=None; headless:bool|None=None; persistent:bool|None=None
@app.put('/api/settings')
def put_settings(s:Settings):
 x=config(); data=s.model_dump(exclude_none=True); remove=data.pop('remove_key',False)
 if 'api_key' in data and data['api_key']: x['api_key']=data.pop('api_key')
 else: data.pop('api_key',None)
 if remove: x.pop('api_key',None)
 x.update(data)
 with conn() as c: c.execute("UPDATE settings SET v=? WHERE k='config'",(json.dumps(x),))
 return {'ok':True,'key_saved':bool(os.getenv('DEEPSEEK_API_KEY') or x.get('api_key'))}
@app.post('/api/test')
async def test():
 try:
  text,n=await deepseek([{'role':'user','content':'Reply with exactly: connected'}]); return {'ok':True,'model':config()['model'],'message':text[:120]}
 except Exception as e: raise HTTPException(400,str(e))
class Start(BaseModel): objective:str
@app.post('/api/start')
async def start(s:Start):
 global runner
 if not s.objective.strip(): raise HTTPException(400,'Objective is required')
 if state['status']=='Running': raise HTTPException(409,'Agent already running')
 stop_event.clear(); pause_event.set(); runner=asyncio.create_task(loop(s.objective.strip())); return {'ok':True}
@app.post('/api/pause')
async def pause(): pause_event.clear(); state['status']='Paused'; state['action']='Paused between operations'; await save_checkpoint(); return {'ok':True}
@app.post('/api/resume')
async def resume():
 if runner and not runner.done(): pause_event.set(); state['status']='Running'; await publish(); return {'ok':True}
 raise HTTPException(409,'No active run to resume; start a new objective.')
@app.post('/api/stop')
async def stop():
 stop_event.set(); pause_event.set(); state['action']='Stopping safely'; await publish(); return {'ok':True}
@app.websocket('/ws')
async def ws(w:WebSocket):
 await w.accept(); hub.clients.add(w); await w.send_json({'type':'snapshot','state':snapshot()})
 try:
  while True: await w.receive_text()
 except WebSocketDisconnect: hub.clients.discard(w)
