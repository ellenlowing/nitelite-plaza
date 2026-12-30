import cv2,numpy as np,mediapipe as mp
from mediapipe.tasks.python import vision,BaseOptions
det=vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(base_options=BaseOptions(model_asset_path='pose.task'),running_mode=vision.RunningMode.VIDEO,min_pose_detection_confidence=.3,min_tracking_confidence=.3))
cap=cv2.VideoCapture('v.mp4');P=[];W=[];T=[];k=0
while 1:
    ok,im=cap.read()
    if not ok:break
    t=cap.get(cv2.CAP_PROP_POS_MSEC); c=cv2.resize(im[60:620,130:690],(1120,1120),interpolation=cv2.INTER_CUBIC) if k<440 else im
    r=det.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB,data=cv2.cvtColor(c,cv2.COLOR_BGR2RGB)),int(k*33.4)+1)
    s,ox,oy=(560,130,60) if k<440 else (720,0,0)
    if r.pose_landmarks:
        P.append([[l.x*s+ox,l.y*s+oy,l.z*s,l.visibility] for l in r.pose_landmarks[0]]); W.append([[l.x,l.y,l.z] for l in r.pose_world_landmarks[0]])
    else: P.append(np.full((33,4),np.nan)); W.append(np.full((33,3),np.nan))
    T.append(t); k+=1
np.savez('mp.npz',P=np.array(P,float),W=np.array(W,float),T=T); print(k,np.isnan(np.array(P)[:,0,0]).sum(),T[:4],T[-2:])
