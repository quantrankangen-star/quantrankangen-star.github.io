# Dựng video dọc từ cảnh quay thật (Pexels) và chữ động. Chạy trong thư mục nháp có sẵn các clip <mã>.mp4, ảnh p<mã>.jpg và font f/: python3 lam.py
# Cảnh: (số thứ tự, tiêu đề, câu phụ, [(nguồn, giây bắt đầu, độ dài, vị trí cắt ngang)])
import subprocess,json,os,sys,numpy as np,wave
from concurrent.futures import ThreadPoolExecutor
V={'1-video-30-12':[
 (0,'Đi làm về mệt,|*nhà lại bừa?*','Chỉ cần dọn *3 chỗ* này trước',[('p8454331',0,1.7),('p7513211',0,2.3)]),
 (1,'*Lối cửa* ra vào','Cất gọn giày dép, mở cửa đã thấy thoáng',[('8995265',.5,4.2)]),
 (2,'*Mặt bàn* ăn','Đồ không dùng để ăn thì về đúng chỗ của nó',[('4391504',.2,2.6,.35),('p6224257',0,2)]),
 (3,'*Mặt bếp*','Lau khô, chỉ để lại vài món dùng mỗi ngày',[('p8581039',0,2.2),('p5591852',0,2.2)]),
 (0,'Mỗi chỗ *5 phút*|Hết giờ là nghỉ','Phần còn lại để mai',[('9583764',5,4.2,.2)]),
 (0,'Nhà mẹ bừa nhất|ở *chỗ nào?*','Kể ở bình luận nhé',[('8581133',3,4)])],
'6-video-04-01':[
 (0,'Mua về rồi *quên*|trong góc tủ?','Mẹ nào cũng từng bị phải không',[('5146954',1,2),('9032882',0,2.2)]),
 (1,'Thịt cá sống:|*hộp kín, để dưới*','Tránh nước chảy xuống đồ ăn chín',[('p9031976',0,2.4),('p5418583',0,2.2)]),
 (2,'*Ghi ngày* cất|lên từng món','Nhìn là biết món nào để lâu rồi',[('4440959',0,2.6),('9032882',5,1.8)]),
 (3,'Một khay|*“ăn trước”*','Để ngang tầm mắt, mở tủ là thấy ngay',[('p4443439',0,2.3),('p4443442',0,2.2)]),
 (4,'*Xem tủ*|rồi mới đi chợ','Khỏi mua trùng món đang có',[('4818232',3,2.3,.12),('p7677892',0,2.2)]),
 (0,'Món nào hay bị|*bỏ quên* nhất?','Các mẹ kể nghe với',[('5146954',7,4)])],
'4-video-02-01':[
 (0,'Quần áo khô rồi,|*cứ nằm đống?*','Thử 3 bước này nha các mẹ',[('p8454330',0,1.8),('8453549',2,2.2)]),
 (1,'Mỗi người *một giỏ*','Rút đồ xuống là chia luôn, khỏi lựa lại',[('p10557078',0,2.3),('8581133',1,2.2)]),
 (2,'Đồ dễ nhăn|*treo luôn*','Sơ mi lên móc ngay, không cần gấp',[('7764682',3,2.3),('8322393',3,2)]),
 (3,'Gấp nhỏ,|*xếp đứng*','Kéo ra là thấy hết, lấy một cái không đổ cả chồng',[('9142394',4,2),('p581087',0,2.6)]),
 (0,'Bé cũng|*cất đồ được*','Giao bé tự cất giỏ của mình, mẹ nhẹ một việc',[('p10557474',0,4.4)]),
 (0,'Nhà mẹ *ai gấp*|quần áo?','Bình luận cho vui nhé',[('8051661',1,4.2)])]}
def ff(*a): subprocess.run(['ffmpeg','-v','error','-y',*map(str,a)],check=True)
os.makedirs('w',exist_ok=True); os.makedirs('out',exist_ok=True)
json.dump({f'{k}_{i}':s[:3] for k,L in V.items() for i,s in enumerate(L)},open('w/t.json','w'),ensure_ascii=False)
subprocess.run(['node',os.path.join(os.path.dirname(os.path.abspath(__file__)),'chu.js')],check=True)
def scene(a):
  k,i,(n,h,sub,shots)=a; o=[]; T=sum(s[2] for s in shots)
  inp=[];fc=''
  for j,s in enumerate(shots):
    x=s[3] if len(s)>3 else .5; N=round(s[2]*30)
    if s[0][0]=='p':
      inp+=['-i',s[0]+'.jpg']; z=f"1+0.0011*on" if (i+j)%2==0 else f"1.13-0.0011*on"
      fc+=f"[{j}:v]scale=2160:3840:force_original_aspect_ratio=increase:flags=lanczos,crop=2160:3840,zoompan=z='{z}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={N}:s=1080x1920:fps=30"
    else:
      inp+=['-ss',s[1],'-t',s[2]+.3,'-i',s[0]+'.mp4']; fc+=f"[{j}:v]fps=30,scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920:(iw-1080)*{x}:(ih-1920)/2,tpad=stop_mode=clone:stop_duration=1"
    fc+=f",trim=end_frame={N},setpts=PTS-STARTPTS,setsar=1,eq=contrast=1.04:saturation=1.08:brightness=0.015,format=yuv420p[s{j}];"
  m=len(shots); b=f'w/{k}_{i}'
  for q in ('a','b'): inp+=['-loop',1,'-framerate',30,'-t',T,'-i',f'{b}_{q}.png']
  fc+=''.join(f'[s{j}]' for j in range(m))+f"concat=n={m}:v=1[v];[{m}:v]format=rgba,fade=in:st=0.05:d=0.25:alpha=1[h];[{m+1}:v]format=rgba,fade=in:st=0.5:d=0.3:alpha=1[u];"
  fc+="[v][h]overlay=0:'if(lt(t,0.4),70*pow(1-t/0.4,3),0)'[y];[y][u]overlay=0:'if(lt(t,0.5),40,if(lt(t,0.85),40*pow(1-(t-0.5)/0.35,3),0))',format=yuv420p[z]"
  ff(*inp,'-filter_complex',fc,'-map','[z]','-t',T,'-c:v','libx264','-preset','veryfast','-crf',19,'-threads',2,b+'.mp4'); return T
def music(T,f,seed):
  sr=44100;x=np.zeros(int((T+2)*sr));beat=60/92;ch=[[60,64,67,71],[57,60,64,67],[53,57,60,64],[55,59,62,65]];r=np.random.default_rng(seed)
  def note(m,t,d,g,soft=False):
    n=int(d*sr);p=int(t*sr);n=min(n,len(x)-p)
    if n<=0:return
    q=np.arange(n)/sr;w=440*2**((m-69)/12)*2*np.pi
    if soft: y=(np.sin(w*q)+.3*np.sin(2*w*q))*np.minimum(1,q/.5)*np.minimum(1,(n/sr-q)/.5)
    else: y=np.sin(w*q)*np.exp(-3.2*q)+.35*np.sin(2*w*q)*np.exp(-6*q)+.12*np.sin(4*w*q)*np.exp(-12*q); y*=np.minimum(1,q/.004)
    x[p:p+n]+=g*y
  b=0
  while b*beat<T:
    c=ch[(b//4+seed)%4]
    if b%4==0:
      for m in c: note(m-12,b*beat,4*beat+.3,.05,True)
      note(c[0]-24,b*beat,2.2,.22)
    if b%4==2: note(c[0]-24,b*beat,1.4,.15)
    for h in (0,.5):
      if r.random()<.8: note(c[r.integers(4)]+12,(b+h)*beat,1.6,.13)
    b+=1
  e=int(.23*sr);x[e:]+=.25*x[:-e].copy();x=x[:int(T*sr)];q=int(1.2*sr);x[-q:]*=np.linspace(1,0,q);x=x/abs(x).max()*.6
  w=wave.open(f,'wb');w.setnchannels(1);w.setsampwidth(2);w.setframerate(sr);w.writeframes((x*32767).astype('<i2').tobytes());w.close()
J=[(k,i,s) for k,L in V.items() for i,s in enumerate(L)]
with ThreadPoolExecutor(3) as p: R=list(p.map(scene,J))
for z,(k,L) in enumerate(V.items()):
  T=sum(t for t,j in zip(R,J) if j[0]==k); music(T,f'w/{k}.wav',z)
  open(f'w/{k}.txt','w').write(''.join(f"file '{k}_{i}.mp4'\n" for i in range(len(L))))
  ff('-f','concat','-i',f'w/{k}.txt','-i',f'w/{k}.wav','-map','0:v','-map','1:a','-c:v','copy','-af','loudnorm=I=-18:TP=-2','-ar',48000,'-ac',2,'-c:a','aac','-b:a','160k','-shortest','-movflags','+faststart',f'out/{k}.mp4'); print(k,round(T,1),'s',os.path.getsize(f'out/{k}.mp4')//1024,'KB')
  ff('-i',f'out/{k}.mp4','-vf',f'fps=9/{T},scale=240:-1,tile=9x1','-frames:v',1,f'w/{k}_s.png')
ff(*sum([['-i',f'w/{k}_s.png'] for k in V],[]),'-filter_complex','vstack=3','sheet2.png')
