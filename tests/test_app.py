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
