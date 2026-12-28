# Nhạc nền nhẹ: piano, guitar dây nylon, bass và dàn dây thu mẫu (FluidR3, giấy phép MIT). Dùng: python3 nhac.py <giây> <file.wav> <số bài 0-2>
# Cần: apt-get install fluidsynth fluid-soundfont-gm; pip install mido
import sys,subprocess,random,mido
T,out,k=float(sys.argv[1]),sys.argv[2],int(sys.argv[3]); r=random.Random(k+7)
BPM=[76,72,80][k]; sec=60/BPM; TPB=480
# hợp âm trầm quanh nốt Đô giữa, giai điệu thưa và không vượt quá Mi5 để khỏi chói
CH=[[[48,55,60,64],[45,52,57,60],[41,48,57,60],[43,50,55,59]],[[41,48,57,60],[43,50,55,59],[40,47,55,59],[45,52,57,60]],[[43,50,59,62],[40,47,55,59],[48,55,60,64],[50,57,62,66]]][k]
MEL=[[67,64,None,62,60,None,64,None],[69,67,None,64,65,None,62,None],[67,66,None,62,64,None,62,None]][k]
ev=[]
def n(ch,p,t,d,v): ev.append((t,1,ch,p,v)); ev.append((t+d,0,ch,p,0))
bars=int(T/(4*sec))+2
for b in range(bars):
  c=CH[b%4]; t=b*4
  n(2,c[0]-12 if c[0]>=43 else c[0],t,3.6,46)
  for p in c[1:]: n(3,p,t,4,30)
  for i,p in enumerate([c[0],c[2],c[3],c[2],c[1],c[2],c[3],c[2]]): n(1,p,t+i*.5+r.uniform(0,.02),1.4,38+r.randint(-4,4)+(6 if i==0 else 0))
  if b%2==1 or b==0:
    for i in range(4):
      p=MEL[(i+(b%4)//2*4)%8]
      if p: n(0,p,t+i+r.uniform(0,.02),1.8,44+r.randint(-4,4))
m=mido.MidiFile(ticks_per_beat=TPB); tr=mido.MidiTrack(); m.tracks.append(tr); tr.append(mido.MetaMessage('set_tempo',tempo=mido.bpm2tempo(BPM)))
for ch,(pg,vol) in enumerate([(0,92),(24,84),(32,80),(48,46)]):
  tr.append(mido.Message('program_change',channel=ch,program=pg)); tr.append(mido.Message('control_change',channel=ch,control=7,value=vol)); tr.append(mido.Message('control_change',channel=ch,control=91,value=70))
last=0
for t,on,ch,p,v in sorted(ev,key=lambda e:(e[0],e[1])):
  q=int(t*TPB); tr.append(mido.Message('note_on' if on else 'note_off',channel=ch,note=p,velocity=v,time=q-last)); last=q
m.save(out+'.mid')
subprocess.run(['fluidsynth','-ni','-q','-g','0.7','-r','48000','-F',out+'.raw.wav','/usr/share/sounds/sf2/FluidR3_GM.sf2',out+'.mid'],check=True,stdout=subprocess.DEVNULL)
subprocess.run(['ffmpeg','-v','error','-y','-i',out+'.raw.wav','-t',str(T),'-af',f'highpass=f=45,lowpass=f=4200,equalizer=f=2800:t=q:w=1:g=-4,afade=in:d=0.6,afade=out:st={T-2}:d=2,loudnorm=I=-21:TP=-3:LRA=9','-ar','48000',out],check=True)
