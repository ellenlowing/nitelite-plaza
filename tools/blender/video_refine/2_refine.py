import numpy as np,jax,jax.numpy as jnp
from scipy.optimize import minimize
from scipy.ndimage import gaussian_filter1d
jax.config.update('jax_enable_x64',True)
from solve import run
m=np.load('mp.npz');P=m['P'];MW=m['W'];d=np.load('moc.npz');R=d['R'];N=[n.split(':')[1] for n in d['N']]
J=['Hips','Spine','Spine1','Spine2','Neck','Head','HeadTop_End','LeftShoulder','LeftArm','LeftForeArm','LeftHand','LeftHandMiddle1','RightShoulder','RightArm','RightForeArm','RightHand','RightHandMiddle1','LeftUpLeg','LeftLeg','LeftFoot','LeftToeBase','RightUpLeg','RightLeg','RightFoot','RightToeBase']
j=J.index; R=R[:,[N.index(x) for x in J]]
nV=460; F_=750.; pit=np.arctan(132/F_); FL=-0.17
c,s=np.cos(pit),np.sin(pit);Rc=np.array([[1,0,0],[0,s,-c],[0,c,s]])
_,_,G=run(F_,pit)                         # hips in the camera's world for video frames 12..458
Q=np.zeros((nV,len(J),3)); Q[12:459]=R[1:448]-R[1:448,:1]+G[:,None]; Q[459]=Q[458]
# the first 12 frames are missing in the mocap: start from the squat pose, swing the limbs to the pose tracker's own 3D guess
W=MW[:,:,[0,2,1]]*[1,1,-1]
Q[:12]=Q[12]
bone=lambda a,b:np.linalg.norm(R[0,j(a)]-R[0,j(b)])
for v in range(12):
    for S,(sh,el,wr,ix,hi,kn,an,to) in(('Left',(11,13,15,19,23,25,27,31)),('Right',(12,14,16,20,24,26,28,32))):
        for ch,ids in((['Arm','ForeArm','Hand','HandMiddle1'],(sh,el,wr,ix)),(['UpLeg','Leg','Foot','ToeBase'],(hi,kn,an,to))):
            for k in range(3):
                a,b=S+ch[k],S+ch[k+1]; dr=W[v,ids[k+1]]-W[v,ids[k]]; Q[v,j(b)]=Q[v,j(a)]+dr/np.linalg.norm(dr)*bone(a,b)
par=[('Hips','Spine'),('Spine','Spine1'),('Spine1','Spine2'),('Spine2','Neck'),('Neck','Head'),('Head','HeadTop_End')]
for S in('Left','Right'): par+=[('Spine2',S+'Shoulder'),(S+'Shoulder',S+'Arm'),(S+'Arm',S+'ForeArm'),(S+'ForeArm',S+'Hand'),(S+'Hand',S+'HandMiddle1'),('Hips',S+'UpLeg'),(S+'UpLeg',S+'Leg'),(S+'Leg',S+'Foot'),(S+'Foot',S+'ToeBase')]
par+=[('LeftUpLeg','RightUpLeg'),('LeftArm','RightArm'),('Hips','Spine2'),('Spine2','LeftArm'),('Spine2','RightArm')]
a=np.array([j(x) for x,_ in par]);b=np.array([j(y) for _,y in par]); Lr=np.linalg.norm(R[:,b]-R[:,a],axis=-1); L=np.median(Lr,0)
print('bone length spread',(Lr.std(0)/L).max().round(3))
D0=Q[:,b]-Q[:,a]; D0/=np.linalg.norm(D0,axis=-1,keepdims=True)
trunk=np.array([1. if k in(0,1,2,3,4,5,6,11,12,21,22,23,24) else .0 for k in range(len(par))])
tr=np.where(np.arange(len(par))<22,1.,1.)
pw=np.full((nV,len(par)),.12); pw[:,:6]=.3; pw[:12]=.10; pw[:12,:6]=.4
pw[276:306]*=.35; pw[306:330]*=.6
mp_i=[11,12,13,14,15,16,19,20,23,24,25,26,27,28,31,32]; mp_j=[j(x) for x in('LeftArm','RightArm','LeftForeArm','RightForeArm','LeftHand','RightHand','LeftHandMiddle1','RightHandMiddle1','LeftUpLeg','RightUpLeg','LeftLeg','RightLeg','LeftFoot','RightFoot','LeftToeBase','RightToeBase')]
uv=P[:nV,mp_i,:2]; w2=np.clip(P[:nV,mp_i,3],.1,1); w2[:,6:8]*=.5; w2[:,14:]*=.6; w2[:,8:10]*=.6; w2[:,:2]*=.8
ear=P[:nV,[7,8],:2].mean(1)
AIR=[(1,6),(15,23),(195,199),(243,252),(268,280),(316,320),(331,335),(382,391),(425,428)]
air=np.zeros(nV,bool)
for x,y in AIR: air[x:y+1]=True
HAND=np.zeros((nV,2),bool); HAND[281:299,:]=1; HAND[299:302,1]=1
KNEE=np.zeros((nV,2),bool); KNEE[286:313,:]=1
jf=np.array([j('LeftToeBase'),j('RightToeBase')]);jh=np.array([j('LeftHand'),j('RightHand')]);jk=np.array([j('LeftLeg'),j('RightLeg')])
rob=lambda e2,k:k*k*(jnp.sqrt(1+e2/(k*k))-1)
def cost(x):
    X=x.reshape(nV,len(J),3); C=X@Rc.T; u=F_*C[...,0]/C[...,2]+360; t=F_*C[...,1]/C[...,2]+360
    e=((u[:,mp_j]-uv[...,0])**2+(t[:,mp_j]-uv[...,1])**2)/36; r=jnp.sum(w2*rob(e,2.))
    hu=.5*(u[:,j('Head')]+u[:,j('HeadTop_End')]);ht=.5*(t[:,j('Head')]+t[:,j('HeadTop_End')]); r+=.4*jnp.sum(rob(((hu-ear[:,0])**2+(ht-ear[:,1])**2)/36,2.))
    B=X[:,b]-X[:,a]; ln=jnp.linalg.norm(B,axis=-1); r+=jnp.sum(((ln-L)/.006)**2)
    r+=jnp.sum(pw*jnp.sum((B/ln[...,None]-D0)**2,-1))*100
    acc=X[2:]-2*X[1:-1]+X[:-2]; r+=jnp.sum((acc/.04)**2)*.5
    z=X[...,2]-FL; r+=jnp.sum((jnp.minimum(z-.03,0)/.01)**2)
    lo=-jnp.log(jnp.sum(jnp.exp(-z*60),1))/60
    r+=jnp.sum(jnp.where(air,0,((lo-.03)/.02)**2))
    r+=jnp.sum(HAND*((z[:,jh]-.05)/.02)**2)+jnp.sum(KNEE*((z[:,jk]-.06)/.02)**2)
    return r
g=jax.jit(jax.value_and_grad(cost)); fn=lambda x:tuple(np.asarray(k,float) if n else float(k) for n,k in enumerate(g(x)))
r=minimize(fn,Q.ravel(),jac=True,method='L-BFGS-B',options=dict(maxiter=2500,maxfun=3000,maxcor=30)); X=r.x.reshape(Q.shape); print(r.nit,r.fun,fn(Q.ravel())[0])
C=X@Rc.T; e=np.hypot(F_*C[:,mp_j,0]/C[:,mp_j,2]+360-uv[...,0],F_*C[:,mp_j,1]/C[:,mp_j,2]+360-uv[...,1])
print('reproj median',np.median(e),'by 20 frames',[int(e[k:k+20].mean()) for k in range(0,nV,20)])
ang=np.degrees(np.arccos(np.clip(((X[:,b]-X[:,a])/np.linalg.norm(X[:,b]-X[:,a],axis=-1,keepdims=True)*D0).sum(-1),-1,1))); print('change vs mocap deg',[(par[k][1],int(ang[12:459,k].mean()),int(ang[12:459,k].max())) for k in range(21)])
lo=(X[...,2]-FL).min(1); print('low',[(v,round(lo[v],2)) for v in range(nV) if lo[v]>.05])
np.savez('refined.npz',X=X,J=J,FL=FL)
air_h=np.clip(lo-.045,0,None)*(np.array([any(x-1<=v<=y+1 for x,y in AIR) for v in range(nV)]))
np.savez('refined.npz',X=X,J=J,FL=FL,air=air_h,hip_height=R[0,0,2])
