import argparse,json
from pathlib import Path
from . import list_sources,ensure_extraction,profile_identity,SourceError
p=argparse.ArgumentParser();p.add_argument('command',choices=('catalog','prepare','profile'));p.add_argument('--repo',type=Path,required=True);p.add_argument('--source-id');a=p.parse_args()
try:
    result=list_sources(a.repo) if a.command=='catalog' else profile_identity(a.repo) if a.command=='profile' else ensure_extraction(a.repo,a.source_id)
    print(json.dumps(result,ensure_ascii=False))
except Exception as e:
    print(json.dumps({'status':'HOLD','reason':e.code if isinstance(e,SourceError) else 'SOURCE_'+type(e).__name__.upper()}));raise SystemExit(2)
