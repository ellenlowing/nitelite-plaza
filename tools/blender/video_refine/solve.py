import numpy as np
from scipy.optimize import minimize
m=np.load('mp.npz');P=m['P'];d=np.load('moc.npz');R=d['R'];N=[n.split(':')[1] for n in d['N']];i=N.index
pairs=[(11,'LeftArm'),(12,'RightArm'),(13,'LeftForeArm'),(14,'RightForeArm'),(15,'LeftHand'),(16,'RightHand'),(23,'LeftUpLeg'),(24,'RightUpLeg'),(25,'LeftLeg'),(26,'RightLeg'),(27,'LeftFoot'),(28,'RightFoot'),(31,'LeftToeBase'),(32,'RightToeBase')]
mi=[a for a,_ in pairs];oi=[i(b) for _,b in pairs]
vs=np.arange(12,459);uv=P[vs][:,mi,:2];vis=P[vs][:,mi,3]
X=R[vs-11][:,oi]-R[vs-11][:,[i('Hips')]]     # blender: x left(image right), y away, z up
def run(f,pitch,full=False):
    # camera at origin looking +y pitched up; coords: right=x, down, forward
    c,s=np.cos(pitch),np.sin(pitch)
    Rc=np.array([[1,0,0],[0,s,-c],[0,c,s]])
    C=X@Rc.T; a=(uv[...,0]-360)/f; b=(uv[...,1]-360)/f; T=np.zeros((len(vs),3)); w=vis+.05
    for it in range(4):
        # x+tx = a(z+tz) ; y+ty=b(z+tz)
        A=np.zeros((len(vs),28,3));B=np.zeros((len(vs),28)); W=np.concatenate([w,w],1)
        A[:,:14,0]=1;A[:,:14,2]=-a;B[:,:14]=a*C[...,2]-C[...,0]
        A[:,14:,1]=1;A[:,14:,2]=-b;B[:,14:]=b*C[...,2]-C[...,1]
        AtA=np.einsum('nki,nk,nkj->nij',A,W,A);Atb=np.einsum('nki,nk,nk->ni',A,W,B);T=np.linalg.solve(AtA,Atb[...,None])[...,0]
        Q=C+T[:,None];e=np.hypot(f*Q[...,0]/Q[...,2]+360-uv[...,0],f*Q[...,1]/Q[...,2]+360-uv[...,1]);w=(vis+.05)/(1+(e/12)**2)
    G=T@Rc; return (np.mean(np.minimum(e,40)),e,G)
if __name__=='__main__':
    for f in(450,600,750,900,1100):
        print(f,[(round(np.degrees(p),1),round(run(f,p)[0],2)) for p in np.radians([-5,0,5,10,15,20])], 'horizon pitch',round(np.degrees(np.arctan(132/f)),1))
    f=750;p=np.arctan(132/f);_,e,G=run(f,p)
    F=X+G[:,None]; low=F[...,2].min(1)
    print('err median',np.median(e))
    for k in range(0,447,3): print(vs[k],G[k].round(2),'low',low[k].round(2),'e',e[k].mean().round(0),end=' | ' if k%6 else '\n')
