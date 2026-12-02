import pathlib,subprocess,json,os
root=pathlib.Path('/tmp/dsh-compat');rows=json.loads((root/'packed-results.json').read_text());results=[]
for row in rows:
 v=row['version'];dest=root/'npm'/v
 typ=subprocess.run(['node',str(root/'npm/0.2.2-alpha.2/node_modules/typescript/bin/tsc'),'--noEmit','--strict','--skipLibCheck','--module','NodeNext','--target','ES2022',str(dest/'seams.mts')],capture_output=True,text=True)
 (root/'npm'/(v+'-types.log')).write_text(typ.stdout+typ.stderr)
 result={'version':v,'typecheck':'PASS' if typ.returncode==0 else 'FAIL','packedInstall':row['install'],'packedRuntime':row['runtime']}
 if row['runtime']=='PASS':
  test=subprocess.run(['node',str(root/'plugin-smoke.mjs'),v],env={**os.environ,'DSH_ADVISOR_INSTALLED':'1','DSH_NO_PLAN':'1'},capture_output=True,text=True)
  (root/'npm'/(v+'-no-plan.log')).write_text(test.stdout+test.stderr)
  result['noPlanProfile']='PASS' if test.returncode==0 else 'FAIL'
  if test.returncode:result['error']=test.stdout+test.stderr
 else:result['noPlanProfile']='BLOCKED by host initialization'
 results.append(result);print(json.dumps(result),flush=True)
(root/'final-results.json').write_text(json.dumps(results,indent=2)+'\n')
assert all(r['typecheck']=='PASS' for r in results)
assert all(r['noPlanProfile']=='PASS' for r in results if r['version']!='0.2.3-alpha.1')
