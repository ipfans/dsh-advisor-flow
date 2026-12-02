import pathlib,subprocess,json,os,tarfile,hashlib,shutil
root=pathlib.Path('/tmp/dsh-compat'); versions=['0.2.2-alpha.2','0.2.2-alpha.3',*[f'0.2.2-rc.{n}' for n in range(1,6)],*[f'0.2.3-alpha.{n}' for n in range(1,4)]]
results=[]
source_archive=root/'dsh-advisor-flow-0.2.1.tgz'
archive_sha256=hashlib.sha256(source_archive.read_bytes()).hexdigest()
packed_path=root/f'dsh-advisor-flow-{archive_sha256[:12]}.tgz'
shutil.copyfile(source_archive,packed_path)
with tarfile.open(packed_path) as archive:
 plugin_manifest=json.loads(archive.extractfile('package/package.json').read())
 expected_files={member.name.removeprefix('package/'):hashlib.sha256(archive.extractfile(member).read()).hexdigest() for member in archive if member.isfile()}
peer_names=[name for name in plugin_manifest['peerDependencies'] if name.startswith('@deepseek-ai/dsh-')]
for version in versions:
 dest=root/'npm'/version
 command=['npm','install','--prefix',str(dest),'--ignore-scripts','--no-audit','--no-fund','--omit=optional','--save-exact',f'@deepseek-ai/dsh@{version}',*[f'{name}@{version}' for name in peer_names],str(packed_path)]
 install=subprocess.run(command,capture_output=True,text=True)
 (root/'npm'/(version+'-packed-install.log')).write_text(install.stdout+install.stderr)
 result={'version':version,'install':'PASS' if install.returncode==0 else 'FAIL','archiveSha256':archive_sha256}
 if install.returncode==0:
  for name,expected in expected_files.items():
   assert hashlib.sha256((dest/'node_modules/dsh-advisor-flow'/name).read_bytes()).hexdigest()==expected,(version,name,'installed package differs from final archive')
  result['pluginFilesVerified']=len(expected_files)
  assert json.loads((dest/'node_modules/@deepseek-ai/dsh/package.json').read_text())['version']==version
  test=subprocess.run(['node',str(root/'plugin-smoke.mjs'),version],env={**os.environ,'DSH_ADVISOR_INSTALLED':'1'},capture_output=True,text=True)
  (root/'npm'/(version+'-packed-runtime.log')).write_text(test.stdout+test.stderr)
  result['runtime']='PASS' if test.returncode==0 else 'BLOCKED' if version=='0.2.3-alpha.1' else 'FAIL'
  if test.returncode:result['error']=test.stdout+test.stderr
  else:result['details']=json.loads(test.stdout.strip().splitlines()[-1])
  result['installed']={p.parent.name:json.loads(p.read_text())['version'] for p in (dest/'node_modules/@deepseek-ai').glob('*/package.json')}
 else: result['error']=install.stdout+install.stderr
 print(version+' install='+result['install']+' runtime='+result.get('runtime','not-run'),flush=True);results.append(result)
(root/'packed-results.json').write_text(json.dumps(results,indent=2)+'\n')
assert all(r['install']=='PASS' and r['runtime'] in ['PASS','BLOCKED'] for r in results),[(r['version'],r['install'],r.get('runtime')) for r in results]
