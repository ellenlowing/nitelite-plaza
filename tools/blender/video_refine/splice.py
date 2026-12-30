# put one glb's dance_1 on another character's glb (same skeleton), keeping the character's own face pickers. args: character.glb dance.glb out.glb [label]
import json,struct,sys
def load(p):
    b=open(p,'rb').read();n=struct.unpack('<I',b[12:16])[0];return json.loads(b[20:20+n]),bytearray(b[28+n:])
A,ab=load(sys.argv[1]);D,db=load(sys.argv[2])
idx={n['name']:i for i,n in enumerate(A['nodes'])}
anim=next(a for a in A['animations'] if a['name']=='dance_1'); new=next(a for a in D['animations'] if a['name']=='dance_1')
def acc(i):
    a=dict(D['accessors'][i]);v=D['bufferViews'][a['bufferView']];st=v.get('byteOffset',0)+a.get('byteOffset',0)
    size={'SCALAR':1,'VEC3':3,'VEC4':4}[a['type']]*4*a['count'];assert a['componentType']==5126 and 'byteStride' not in v
    while len(ab)%4: ab.append(0)
    A['bufferViews'].append(dict(buffer=0,byteOffset=len(ab),byteLength=size)); ab.extend(db[st:st+size])
    a['bufferView']=len(A['bufferViews'])-1;a.pop('byteOffset',None);A['accessors'].append(a);return len(A['accessors'])-1
memo={};out=dict(name='dance_1',channels=[],samplers=[])
take=lambda i:memo.setdefault(i,None) or memo.__setitem__(i,acc(i)) or memo[i]
skip=lambda n:'picker' in n
for c in new['channels']:
    n=D['nodes'][c['target']['node']]['name']
    if skip(n) or n not in idx: continue
    s=new['samplers'][c['sampler']];out['samplers'].append(dict(input=take(s['input']),output=take(s['output']),interpolation=s.get('interpolation','LINEAR')))
    out['channels'].append(dict(sampler=len(out['samplers'])-1,target=dict(node=idx[n],path=c['target']['path'])))
for c in anim['channels']:
    if skip(A['nodes'][c['target']['node']]['name']): out['samplers'].append(anim['samplers'][c['sampler']]);out['channels'].append(dict(sampler=len(out['samplers'])-1,target=c['target']))
A['animations']=[a for a in A['animations'] if a['name'] in('walk','stand')]+[out]
A['buffers'][0]['byteLength']=len(ab)
j=json.dumps(A,separators=(',',':')).encode();j+=b' '*(-len(j)%4);ab+=b'\0'*(-len(ab)%4)
open(sys.argv[3],'wb').write(struct.pack('<4sIII4s',b'glTF',2,12+8+len(j)+8+len(ab),len(j),b'JSON')+j+struct.pack('<I4s',len(ab),b'BIN\0')+ab)
