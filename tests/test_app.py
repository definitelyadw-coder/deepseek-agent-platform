from fastapi.testclient import TestClient
from main import app

def test_dashboard_and_local_settings():
 with TestClient(app) as c:
  assert c.get('/').status_code==200
  assert c.get('/api/state').json()['status']=='Stopped'
  r=c.put('/api/settings',json={'model':'deepseek-chat','token_budget':1234})
  assert r.status_code==200
  assert c.get('/api/settings').json()['token_budget']==1234

def test_key_never_returned():
 with TestClient(app) as c:
  c.put('/api/settings',json={'api_key':'test-secret-value'})
  body=c.get('/api/settings').text
  assert 'test-secret-value' not in body

def test_invalid_settings_rejected():
 with TestClient(app) as c:
  assert c.put('/api/settings',json={'token_budget':-5}).status_code==422
  assert c.put('/api/settings',json={'base_url':'not a url'}).status_code==422

def test_pause_and_stop_without_run():
 with TestClient(app) as c:
  assert c.post('/api/pause').status_code==409
  assert c.post('/api/stop').status_code==200
  s=c.get('/api/state').json()
  assert s['status']=='Stopped' and s['action']!='Stopping safely'

def test_cross_origin_post_rejected():
 with TestClient(app) as c:
  assert c.post('/api/stop',headers={'Origin':'https://evil.example'}).status_code==403
  assert c.post('/api/stop',headers={'Origin':'http://testserver'}).status_code==200

def test_connection_test_without_key():
 with TestClient(app) as c:
  c.put('/api/settings',json={'remove_key':True})
  r=c.post('/api/test')
  assert r.status_code==400 and 'API key' in r.json()['detail']

def test_run_records_tokens_and_calls(monkeypatch):
 import time
 import main
 async def fake(messages): return 'done',7
 monkeypatch.setattr(main,'deepseek',fake)
 with TestClient(app) as c:
  assert c.post('/api/start',json={'objective':'x'}).status_code==200
  for _ in range(50):
   s=c.get('/api/state').json()
   if s['status']!='Running': break
   time.sleep(0.05)
  assert s['status']=='Completed' and s['tokens']==7 and s['calls']==1
