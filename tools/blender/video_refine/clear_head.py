# keep JC's hands and forearms outside the Mii's head: bends the arm directions as little as possible, smoothly over time. args: stage2.blend out.json
import bpy,sys,json,numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from scipy.optimize import minimize
bpy.ops.wm.open_mainfile(filepath=sys.argv[1]);sc=bpy.context.scene;m=bpy.data.objects['Mii Armature'];o=bpy.data.objects['EXP_head']
WIN=[(9,34),(76,104)];M=.075;P=[]
D={}
for a,b in WIN:
    for f in range(a,b+1):
        sc.frame_set(f);dg=bpy.context.evaluated_depsgraph_get();e=o.evaluated_get(dg);t=BVHTree.FromObject(o,dg);mw=e.matrix_world.copy()
        D[f]=dict(t=t,iv=mw.inverted(),s=mw.to_scale().x)
        for S in 'LR':
            pb=m.pose.bones;w=m.matrix_world;h=[np.array(w@pb[n+'.'+S].head) for n in('bicep','forearm','hand')]+[np.array(w@pb['hand.'+S].tail)]
            D[f][S]=h
def sd(f,p):
    d=D[f];q=d['iv']@Vector(p);c,n,_,l=d['t'].find_nearest(q);return l*d['s']*(1 if (q-c).dot(n)>0 else -1)
n_=lambda v:v/np.linalg.norm(v)
passes=[]
for a,b in WIN:
  for S in 'LR':
    fr=list(range(a,b+1));h={f:D[f][S] for f in fr};L=[np.linalg.norm(h[a][k+1]-h[a][k]) for k in range(3)];org={f:np.r_[n_(h[f][1]-h[f][0]),n_(h[f][2]-h[f][1])] for f in fr}
    side=1 if S=='L' else -1
    def coll(f,x):
        u,v=n_(x[:3]),n_(x[3:]);e=h[f][0]+u*L[0];w=e+v*L[1];c=0
        for p,k in((e+v*L[1]*.4,.6),(w,.9),(w+v*L[2]*.5,1.)):c+=max(0,M*k-sd(f,p))**2
        return c
    if max(coll(f,org[f]) for f in fr)<2e-4:continue
    X={f:org[f].copy() for f in fr}
    for sweep in range(14):
        for f in (fr if sweep%2 else fr[::-1]):
            if f in(a,a+1,b-1,b):continue
            tgt=(X[f-1]-org[f-1]+X[f+1]-org[f+1])/2
            def cost(x):
                # a hand that has to leave the head goes round the side, as in the video, not through the face
                w=h[f][0]+n_(x[:3])*L[0]+n_(x[3:])*L[1];return 900*coll(f,x)+.12*((x-org[f])**2).sum()+1.2*((x-org[f]-tgt)**2).sum()+.02*(np.linalg.norm(x[:3])-1)**2
            x0=X[f] if sweep else X[f]+(np.r_[side*.9,-.15,0,side*.9,-.15,0] if coll(f,X[f])>1e-4 else 0)
            r=minimize(cost,x0,method='L-BFGS-B',options=dict(maxiter=12));X[f]=np.r_[n_(r.x[:3]),n_(r.x[3:])]
    print(S,a,b,'worst cm inside before/after',[round(100*max(max(0,-min(sd(f,h[f][0]+n_(x[f][:3])*L[0]+n_(x[f][3:])*(L[1]+q)) for q in(0,L[2]/2))) for f in fr),1) for x in(org,X)],'max turn deg',int(max(np.degrees(np.arccos(np.clip(X[f][3*k:3*k+3]@org[f][3*k:3*k+3],-1,1))) for f in fr for k in(0,1))))
    passes.append(dict(why='hand would go inside the head',side=S,keys=[[a]]+[[f,X[f][:3].round(3).tolist(),X[f][3:].round(3).tolist()] for f in fr[1:-1]]+[[b]]))
json.dump(dict(about="JC's arms kept outside the Mii's head, for 2_retarget_plask.py (ARM_KEYS). Frame = video frame + 1.",passes=passes),open(sys.argv[2],'w'))
