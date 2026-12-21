import os
import sys
import tempfile
from pathlib import Path

# Isolate tests from the real ./data database; must run before `main` is imported.
os.environ['DATA_DIR'] = tempfile.mkdtemp(prefix='agent-test-')
os.environ.pop('DEEPSEEK_API_KEY', None)
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
