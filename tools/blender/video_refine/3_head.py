import numpy as np
from scipy.ndimage import gaussian_filter1d,median_filter
m=np.load('mp.npz');W=m['W'][:460][:,:,[0,2,1]]*[1,1,-1]
z=np.load('refined.npz');X=z['X'];J=list(z['J']);j=J.index
side=W[:,7]-W[:,8]; fwd=W[:,0]-(W[:,7]+W[:,8])/2
side=gaussian_filter1d(median_filter(side,(5,1)),1.5,axis=0);fwd=gaussian_filter1d(median_filter(fwd,(5,1)),1.5,axis=0)
n=lambda a:a/np.linalg.norm(a,axis=-1,keepdims=True)
side=n(side);fwd=n(fwd-side*(fwd*side).sum(-1,keepdims=True))
sh=X[:,j('LeftArm')]-X[:,j('RightArm')]
yaw=lambda v:np.degrees(np.arctan2(v[:,1],v[:,0]))
pitch=np.degrees(np.arcsin(fwd[:,2])); up=n(X[:,j('HeadTop_End')]-X[:,j('Head')]); moc=np.degrees(np.arctan2(-up[:,1],up[:,2]))
for v in range(0,460,12): print(v,'head yaw',int(yaw(side)[v]),'chest yaw',int(yaw(sh)[v]),'mp pitch',int(pitch[v]),'mocap fwd lean',int(moc[v]))
print(np.median(pitch))
np.savez('headdir.npz',side=side,fwd=fwd)
v=np.arange(460);ramp=lambda a,b,c,d:np.clip(np.minimum((v-a)/(b-a),(d-v)/(d-c)),0,1)
fl=ramp(274,281,302,312); lim=-25*(1-fl)+(-2)*fl
p=np.radians(gaussian_filter1d(np.maximum(pitch,lim),1.5)); h=n(np.c_[fwd[:,:2],0*v]); F=h*np.cos(p)[:,None]+np.c_[0*v,0*v,np.sin(p)]
side=n(side-F*(side*F).sum(-1,keepdims=True)); up=np.cross(F,side)
ch=n(X[:,j('Neck')]-X[:,j('Spine2')]); nk=n(up+ch)
Ln=np.linalg.norm(X[0,j('Head')]-X[0,j('Neck')]);Lt=np.linalg.norm(X[0,j('HeadTop_End')]-X[0,j('Head')])
X=X.copy();X[:,j('Head')]=X[:,j('Neck')]+nk*Ln;X[:,j('HeadTop_End')]=X[:,j('Head')]+up*Lt
# the performer holds his hat over his head at 14 s; the Mii's hands would end up inside her chin, so keep them in front of the face
lf=n(X[:,j('LeftArm')]-X[:,j('RightArm')]); front=n(np.cross(lf,ch)); w=ramp(414,419,425,429)[:,None]; Y=X.copy()
for S in('Left','Right'):
    c=[S+'Arm',S+'ForeArm',S+'Hand',S+'HandMiddle1']
    for a,b in zip(c,c[1:]):
        d=X[:,j(b)]-X[:,j(a)];l=np.linalg.norm(d,axis=-1,keepdims=True); Y[:,j(b)]=Y[:,j(a)]+n(d/l+front*w*.9)*l
X=Y
np.savez('final.npz',**{k:z[k] for k in z.files if k!='X'},X=X,head_side=side)
