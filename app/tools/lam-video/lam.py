# Dựng video dọc từ cảnh quay thật (Pexels) và chữ động. Chạy trong thư mục nháp có sẵn các clip <mã>.mp4, ảnh p<mã>.jpg và font f/: python3 lam.py <noi-dung.json>
# Cảnh: (số thứ tự hoặc nhãn như "Phần 1/3", tiêu đề, câu phụ, [(nguồn, giây bắt đầu, độ dài, vị trí cắt ngang)])
# Có giọng đọc: thêm thư mục giọng (<tên video>_<cảnh, từ 1>.wav), cảnh dài theo giọng, cảnh cuối giữ thêm 1 giây; độ dài đoạn cuối mỗi cảnh ghi 0 = phần còn lại.
import subprocess,json,os,sys,wave
from concurrent.futures import ThreadPoolExecutor
V=json.load(open(sys.argv[1],encoding='utf8'))['video']
G=sys.argv[2] if len(sys.argv)>2 else None
def dai(f):
  with wave.open(f) as w: return w.getnframes()/w.getframerate()
if G:
  for k,L in V.items():
    for i,s in enumerate(L):
      t=round((dai(f'{G}/{k}_{i+1}.wav')+(1 if i==len(L)-1 else 0))*30)/30; s[3][-1][2]=round(t-sum(x[2] for x in s[3][:-1]),4); assert s[3][-1][2]>.8,(k,i,s[3])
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
      fc+=f"[{j}:v]scale=2160:3840:force_original_aspect_ratio=increase:flags=lanczos,crop=2160:3840:(iw-2160)*{x}:(ih-3840)/2,zoompan=z='{z}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={N}:s=1080x1920:fps=30"
    else:
      inp+=['-ss',s[1],'-t',s[2]+.3,'-i',s[0]+'.mp4']; fc+=f"[{j}:v]fps=30,scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920:(iw-1080)*{x}:(ih-1920)/2,tpad=stop_mode=clone:stop_duration=1"
    fc+=f",trim=end_frame={N},setpts=PTS-STARTPTS,setsar=1,eq=contrast=1.04:saturation=1.08:brightness=0.015,format=yuv420p[s{j}];"
  m=len(shots); b=f'w/{k}_{i}'
  for q in ('a','b'): inp+=['-loop',1,'-framerate',30,'-t',T,'-i',f'{b}_{q}.png']
  fc+=''.join(f'[s{j}]' for j in range(m))+f"concat=n={m}:v=1[v];[{m}:v]format=rgba,fade=in:st=0.05:d=0.25:alpha=1[h];[{m+1}:v]format=rgba,fade=in:st=0.5:d=0.3:alpha=1[u];"
  fc+="[v][h]overlay=0:'if(lt(t,0.4),70*pow(1-t/0.4,3),0)'[y];[y][u]overlay=0:'if(lt(t,0.5),40,if(lt(t,0.85),40*pow(1-(t-0.5)/0.35,3),0))',format=yuv420p[z]"
  ff(*inp,'-filter_complex',fc,'-map','[z]','-t',T,'-c:v','libx264','-preset','veryfast','-crf',19,'-threads',2,b+'.mp4'); return T
def music(T,f,k): subprocess.run([sys.executable,os.path.join(os.path.dirname(os.path.abspath(__file__)),'nhac.py'),str(T),f,str(k%3)],check=True)
J=[(k,i,s) for k,L in V.items() for i,s in enumerate(L)]
with ThreadPoolExecutor(3) as p: R=list(p.map(scene,J))
for z,(k,L) in enumerate(V.items()):
  T=sum(t for t,j in zip(R,J) if j[0]==k); music(T,f'w/{k}.wav',z)
  if G:
    n=len(L); D=[t for t,j in zip(R,J) if j[0]==k]
    fc=''.join(f'[{i}:a]aformat=sample_rates=48000:channel_layouts=stereo,apad,atrim=0:{t:.4f}[a{i}];' for i,t in enumerate(D))+''.join(f'[a{i}]' for i in range(n))+f'concat=n={n}:v=0:a=1,loudnorm=I=-16:TP=-2:LRA=7,aresample=48000,asplit[g][s];[{n}:a]volume=-5dB[m];[m][s]sidechaincompress=threshold=0.03:ratio=5:attack=40:release=500[d];[g][d]amix=inputs=2:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=9,aresample=48000[o]'
    ff(*sum([['-i',f'{G}/{k}_{i+1}.wav'] for i in range(n)],[]),'-i',f'w/{k}.wav','-filter_complex',fc,'-map','[o]','-t',T,f'w/{k}_g.wav'); os.replace(f'w/{k}_g.wav',f'w/{k}.wav')
  open(f'w/{k}.txt','w').write(''.join(f"file '{k}_{i}.mp4'\n" for i in range(len(L))))
  ff('-f','concat','-i',f'w/{k}.txt','-i',f'w/{k}.wav','-map','0:v','-map','1:a','-c:v','copy','-ar',48000,'-ac',2,'-c:a','aac','-b:a','160k','-af','apad','-t',T,'-movflags','+faststart',f'out/{k}.mp4'); print(k,round(T,1),'s',os.path.getsize(f'out/{k}.mp4')//1024,'KB')
  ff('-i',f'out/{k}.mp4','-vf',f'fps=9/{T},scale=240:-1,tile=9x1','-frames:v',1,f'w/{k}_s.png')
if len(V)>1: ff(*sum([['-i',f'w/{k}_s.png'] for k in V],[]),'-filter_complex',f'vstack={len(V)}','sheet2.png')
