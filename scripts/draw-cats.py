#!/usr/bin/env python3
# Draws the README cats: Ping Bot's own cat, in white-page hand-drawn scenes.
import os,subprocess,sys,shutil,tempfile
from concurrent.futures import ThreadPoolExecutor
K,R,O,B,G,P='#111','#d42a2a','#f08a1c','#2f66c9','#cfcfcf','#ffb9c8'
def p(d,w=7,c=K,f='none',x=''): return f'<path d="{d}" stroke="{c}" stroke-width="{w}" fill="{f}" stroke-linecap="round" stroke-linejoin="round" {x}/>'
def t(x,y,s,c=K,z=34,a='middle',r=0): return f'<text x="{x}" y="{y}" fill="{c}" font-size="{z}" text-anchor="{a}" transform="rotate({r} {x} {y})">{s}</text>'
def g(x,y,s,*k,r=0): return f'<g transform="translate({x} {y}) rotate({r}) scale({s})">{"".join(k)}</g>'
def box(x,y,w,h,s='',z=28,c=K,f='#fff'): return p(f'M{x} {y+3} L{x+w} {y} L{x+w-2} {y+h} L{x+2} {y+h-2} Z',6,K,f)+(t(x+w/2,y+h/2+z*.35,s,c,z) if s else '')
def arrow(x1,y1,x2,y2,c=O,bend=0):
    import math
    mx,my=(x1+x2)/2,(y1+y2)/2+bend; a=math.atan2(y2-my,x2-mx); h=lambda q:(x2-22*math.cos(a+q),y2-22*math.sin(a+q)); u,v=h(.5),h(-.5)
    return p(f'M{x1} {y1} Q{mx} {my} {x2} {y2} M{u[0]:.0f} {u[1]:.0f} L{x2} {y2} L{v[0]:.0f} {v[1]:.0f}',5,c)
EYES={'dot':'<circle cx="-46" cy="16" r="8"/><circle cx="46" cy="16" r="8"/>','shut':p('M-58 16 Q-46 26 -34 16 M34 16 Q46 26 58 16',6),'happy':p('M-58 20 Q-46 6 -34 20 M34 20 Q46 6 58 20',6),
 'wide':'<circle cx="-46" cy="14" r="15" fill="#fff" stroke="#111" stroke-width="6"/><circle cx="46" cy="14" r="15" fill="#fff" stroke="#111" stroke-width="6"/><circle cx="-46" cy="14" r="5"/><circle cx="46" cy="14" r="5"/>',
 'side':'<circle cx="-38" cy="16" r="8"/><circle cx="54" cy="16" r="8"/>','cool':p('M-70 4 L70 4 L64 30 L14 30 L6 12 L-6 12 L-14 30 L-64 30 Z',4,K,K)}
MOUTH={'w':p('M-18 34 Q-9 46 0 35 Q9 46 18 34',6),'o':p('M-26 34 Q0 26 26 34 L24 56 Q0 62 -24 56 Z',8,K,P),'flat':p('M-12 40 L12 40',6),'yell':p('M-14 30 Q10 22 18 40 Q18 70 0 72 Q-16 70 -14 30 Z',8,K,P),'wob':p('M-20 42 Q-13 34 -6 42 Q1 50 8 42 Q14 35 20 42',6)}
def head(e='dot',m='w',blush=True):
    return p('M-96 10 C-92 -30 -72 -76 -54 -74 C-40 -72 -30 -50 -22 -43 L22 -44 C30 -52 42 -76 58 -74 C76 -70 92 -30 97 10 C100 40 92 60 70 70 C40 82 -40 82 -70 70 C-92 60 -100 40 -96 10 Z',0,'none','#fff')+\
     p('M-92 2 C-88 -32 -72 -76 -54 -74 C-40 -72 -30 -50 -22 -43 L22 -44 C30 -52 42 -76 58 -74 C76 -70 88 -32 93 2 M-88 42 C-82 62 -64 72 -42 75 M89 42 C83 62 66 72 44 75',9)+\
     p('M-16 -36 L-15 -18 M1 -36 L1 -16 M18 -36 L17 -18',8,G)+p('M-118 14 L-96 17 M-116 34 L-94 32 M118 12 L96 16 M117 33 L95 32',7)+\
     ('<ellipse cx="-68" cy="36" rx="12" ry="7" fill="#ffd3dc"/><ellipse cx="68" cy="36" rx="12" ry="7" fill="#ffd3dc"/>' if blush else '')+EYES[e]+MOUTH[m]
def cat(x,y,s=1,e='dot',m='w',L='M-52 92 C-70 104 -72 122 -60 130',Rr='M52 92 C70 104 72 122 60 130',tail=1,legs=1,r=0,hat=''):
    b=(p('M62 160 C104 168 122 138 108 112 C102 102 92 108 96 118',8) if tail else '')+\
      p('M-52 70 C-66 110 -66 150 -60 186 L-32 186 L-29 170 L29 170 L32 186 L60 186 C66 150 66 110 52 70 Z',0,'none','#fff')+\
      (p('M-54 76 C-66 112 -66 150 -60 186 L-32 186 L-29 170 L29 170 L32 186 L60 186 C66 150 66 112 54 76',9) if legs else p('M-54 76 C-64 104 -64 130 -62 150 M54 76 C64 104 64 130 62 150',9))
    return g(x,y,s,b,head(e,m),p(L,9) if L else '',p(Rr,9) if Rr else '',hat,r=r)
def loaf(x,y,s=1,e='shut',m='w'): return g(x,y,s,p('M-60 66 C-96 80 -104 128 -84 136 L150 136 C190 130 188 70 130 60 L60 60 Z',9,K,'#fff')+p('M150 136 C200 138 214 112 190 104',8),head(e,m))
Z=lambda x,y,c=B: t(x,y,'z',c,34)+t(x+26,y-30,'z',c,46)+t(x+60,y-70,'Z',c,62)
S={}
key=lambda x,y,c,r=0: g(x,y,1,'<circle cx="0" cy="0" r="17" fill="#fff" stroke="%s" stroke-width="7"/>'%c+p('M17 0 L62 0 M48 0 L48 14 M60 0 L60 12',7,c),r=r)
S['one-door']=t(790,110,'one door. that is the whole idea.',R,50)+p('M560 132 Q790 144 1020 130',5,R)+\
  ''.join([box(90,560,200,74,'ChatGPT'),box(120,484,170,74,'Copilot'),box(80,408,190,74,'Gemini'),box(310,562,190,74,'free keys'),box(335,486,150,74,'more keys',24)])+key(330,440,O,-20)+key(430,400,B,25)+key(255,350,K,-50)+\
  t(290,700,'too many logins',B,34)+cat(690,400,1.25,'wide','yell','M-52 92 C-84 88 -112 78 -134 64','M52 92 C80 96 104 94 128 86')+arrow(790,700,975,700,O)+t(885,750,'in you go',O,34)+\
  p('M1060 660 L1060 250 Q1180 190 1300 250 L1300 660 Z',9,K,'#fff')+p('M1060 250 L1000 300 L1000 700 L1060 660',8,K,'#fff')+'<circle cx="1016" cy="486" r="9"/>'+box(1105,290,150,60,'/v1',36,B)+cat(1182,490,.72,'happy','w')+t(1400,420,'smol',B,34)+t(1400,462,'doorman',B,34)
stone=lambda x,y,s,c=K: p(f'M{x-105} {y} C{x-100} {y-34} {x+100} {y-36} {x+106} {y} C{x+96} {y+38} {x-96} {y+36} {x-105} {y} Z',7,K,'#fff')+t(x,y+12,s,c,30)
S['failover']=t(800,105,'limit hit? hop.',R,54)+stone(260,690,'GPT-6',R)+p('M236 656 L252 676 L238 700 L258 722',5,R)+stone(620,640,'Gemini')+stone(960,690,'free pool')+stone(1300,640,'one more',K)+\
  ''.join(p(f'M{x} {y} q18 -12 36 0 t36 0 t36 0',4,B) for x,y in[(90,790),(400,760),(740,800),(1080,770),(1400,800),(560,820)])+\
  t(250,590,'429',R,56,r=-8)+p('M270 520 Q420 250 560 400',5,O,x='stroke-dasharray="4 18"')+cat(650,330,1.15,'wide','o','M-52 92 C-90 70 -112 50 -126 22','M52 92 C90 70 112 50 126 22',r=14)+arrow(790,470,930,630,O,-60)+t(1120,400,'nobody notices',B,38)+t(1120,446,'(except the cat)',B,30)
belt=lambda x,y,w: p(f'M{x} {y} L{x+w} {y-3} M{x} {y+44} L{x+w} {y+42} M{x} {y} Q{x-22} {y+22} {x} {y+44} M{x+w} {y-3} Q{x+w+22} {y+20} {x+w} {y+42}',6)+''.join(f'<circle cx="{i}" cy="{y+21}" r="10" fill="#fff" stroke="#111" stroke-width="5"/>' for i in range(x+30,x+w,120))
S['factory']=t(800,95,'one big job, many small paws',R,50)+belt(110,640,1380)+box(130,572,120,66,'goal',28,R)+\
  cat(330,380,.95,'side','flat','M-52 92 C-84 104 -92 130 -84 150','M52 92 C84 104 96 126 100 150')+t(330,240,'planner',B,34)+\
  ''.join(cat(x,400,.85,e,m,'M-52 92 C-70 120 -68 160 -52 190','M52 92 C70 120 68 160 52 190') for x,e,m in[(600,'dot','wob'),(800,'happy','w'),(1000,'dot','flat')])+t(800,268,'workers',B,34)+\
  ''.join(box(x,590,74,48) for x in(565,765,965))+cat(1240,380,.95,'wide','flat','M-52 92 C-72 100 -74 120 -60 130','M52 92 C80 90 96 76 104 56',tail=0)+'<circle cx="1362" cy="402" r="34" fill="#eef5ff" stroke="#111" stroke-width="8"/>'+p('M1344 432 L1334 458',9)+t(1240,240,'reviewer',B,34)+\
  box(1350,560,130,78,'done',30,R)+arrow(160,740,1440,740,O)+t(800,800,'no cat was paid for this',O,34)
bub=lambda x,y,w,s,c=G,tc='#9a9a9a',z=28: p(f'M{x} {y} L{x+w} {y-3} Q{x+w+16} {y+30} {x+w} {y+62} L{x+44} {y+64} L{x+20} {y+88} L{x+22} {y+64} L{x} {y+62} Q{x-14} {y+30} {x} {y} Z',6,c,'#fff')+t(x+w/2,y+42,s,tc,z)
S['ping']=t(800,100,'ignores everything. until...',R,50)+bub(120,200,230,'lol ok')+bub(90,350,270,'bro where r u')+bub(170,500,220,'good morning')+bub(430,180,220,'forwarded x99')+t(250,690,'not my business',B,36)+\
  cat(740,400,1.45,'wide','o','M-52 92 C-70 104 -72 122 -60 130','M52 92 C88 84 108 62 118 34')+p('M828 268 q20 -26 12 -54 M858 280 q34 -24 34 -58',6,O)+bub(1060,290,360,'/ping hi',K,K,44)+arrow(1050,400,930,390,O,-20)+t(1230,480,'oh. that is me.',R,40)
S['sandbox']=t(800,100,'if i fits, i runs',R,54)+cat(800,330,1.35,'happy','w','M-52 92 C-84 108 -96 130 -100 152','M52 92 C84 108 96 130 100 152',tail=0,legs=0)+p('M540 500 L1060 496 L1030 740 L572 742 Z',9,K,'#fff')+p('M540 500 L470 440 M1060 496 L1130 436',9)+t(800,630,'SANDBOX',K,60)+t(800,685,'~/Orchestra-Workspace',B,30)+\
  box(120,330,190,74,'secrets',28)+box(150,440,190,74,'Documents',28)+box(1280,330,190,74,'internet',28)+box(1260,440,190,74,'sudo',28)+''.join(p(f'M{x} {y} l150 56 m0 -56 l-150 56',6,R) for x,y in[(140,338),(170,448),(1300,338),(1280,448)])+t(230,590,'no paws here',R,34)+t(1365,590,'or here',R,34)
dog=p('M-70 -60 C-120 -70 -138 -10 -116 30 C-100 40 -88 10 -84 -20 Z M70 -60 C120 -70 138 -10 116 30 C100 40 88 10 84 -20 Z',8,K,'#c79a6b')+'<ellipse cx="0" cy="26" rx="15" ry="10"/>'+p('M-14 78 L14 78',12,R)+'<circle cx="0" cy="94" r="11" fill="#ffd257" stroke="#111" stroke-width="5"/>'
S['watchdog']=t(800,100,'the watchdog (technically a cat)',R,50)+cat(620,370,1.5,'side','flat',hat=dog)+t(620,735,'woof. i guess.',B,38)+box(1010,330,330,260)+p('M1050 400 L1300 398 M1050 440 L1240 438 M1050 480 L1280 478',6,G)+t(1175,560,'free pool',K,30)+p('M1140 590 L1120 660 L1240 660 L1215 590',7)+Z(1330,320)+p('M770 520 C860 560 930 530 1000 480',9)+p('M985 445 l-16 -22 M1000 425 l-4 -28 M960 470 l-26 -12',5,O)+t(900,630,'boop',O,44,r=-8)+t(1175,730,'frozen 90s? restarted.',B,34)
S['pause']=t(800,110,'/ping pause',R,56)+loaf(730,430,1.6)+Z(930,330)+p('M420 652 L1180 648',6)+t(800,730,'0 tokens. only bread.',B,44)+box(150,420,180,100,'AI: off',34,R)+box(1290,420,200,100,'site: on',34,B)
S['edit']=t(800,100,'typed it wrong? un-type it.',R,50)+bub(150,300,420,'helo can u hlep',K,K,40)+p('M176 336 L548 346',7,R)+g(860,420,1.3,'',cat(0,0,1,'side','wob','M-52 92 C-90 84 -116 72 -136 44','M52 92 C20 108 -60 92 -118 66'))+g(640,440,1,p('M-60 60 L90 -120 L124 -92 L-26 88 Z',8,K,'#ffd257')+p('M-60 60 L-74 104 L-26 88',8,K,'#fff')+p('M90 -120 L112 -146 L146 -118 L124 -92 Z',8,K,P))+arrow(1020,430,1130,400,O,-20)+bub(1150,340,340,'hello, help?',K,K,40)+t(1320,490,'much better',B,36)+t(360,470,'we saw nothing',B,36)
S['moving']=t(800,100,'moved out. rent is now zero-ish.',R,50)+box(110,400,290,230,'container',36)+p('M110 400 L180 350 L460 346 L400 400 M460 346 L456 574 L400 630',6)+t(270,700,'rs 66 a day',R,36)+\
  cat(740,380,1.25,'happy','w','M-52 92 C-72 104 -74 122 -60 130','M52 92 C74 78 78 62 70 46')+p('M812 452 L900 250',9)+p('M900 250 C840 200 860 150 920 156 C985 150 990 220 930 250 Z',8,K,'#ffe9b8')+t(918,215,'data',K,28)+arrow(560,720,1080,720,O)+t(820,770,'the chats came too',O,34)+\
  p('M1130 630 L1130 410 L1290 290 L1450 410 L1450 630 Z',9,K,'#fff')+p('M1250 630 L1250 510 L1330 508 L1330 630',7)+t(1290,450,'tiny VM',K,38)+t(1290,700,'Jakarta, free size',B,36)
S['bye']=loaf(330,430,1.1,'happy','w')+cat(800,370,1.35,'happy','o','M-52 92 C-70 104 -72 122 -60 130','M52 92 C96 70 112 40 108 4')+p('M962 330 q22 14 18 40 M986 310 q32 22 26 62',6,O)+cat(1230,420,1.05,'cool','flat')+t(800,130,'ok bye. /ping if u need me',R,50)+p('M180 648 L1420 644',6)+t(330,710,'bread',B,30)+t(800,710,'ping',B,30)+t(1230,710,'management',B,30)
S['browser']=t(800,95,'one browser. two sets of paws.',R,52)+box(430,170,740,480)+p('M432 236 L1168 233',6)+''.join(f'<circle cx="{x}" cy="204" r="9" fill="{c}" stroke="#111" stroke-width="4"/>' for x,c in[(462,'#ff9a8f'),(492,'#ffd98a'),(522,'#a8e0a0')])+box(560,186,470,36,'www.very-important-cat-facts',22)+\
  t(800,300,'Cats: still correct about everything',K,30)+p('M500 340 L760 338 M500 376 L720 374 M500 412 L750 410',6,G)+box(850,330,250,130)+g(975,392,.45,head('cool','flat'))+box(690,520,220,70,'buy 900 cans',28,R)+\
  cat(235,400,1.15,'side','w','M-52 92 C-84 104 -92 126 -88 146','M52 92 C110 96 160 100 214 112',tail=0)+t(235,680,'ping',B,36)+cat(1370,400,1.15,'dot','wob','M-52 92 C-110 96 -160 104 -216 130','M52 92 C84 104 92 126 88 146')+t(1370,680,'you',B,36)+\
  arrow(800,735,800,604,O)+t(800,780,'asks before buying the cans',O,36)
S['devices']=t(800,95,'one cat, every screen you own',R,52)+cat(800,330,1.4,'cool','w','M-52 92 C-100 76 -124 52 -140 22','M52 92 C100 76 124 52 140 22',tail=0)+\
  p('M120 560 L130 400 L390 398 L400 560 Z',8,K,'#fff')+p('M90 566 L430 563 L412 590 L108 592 Z',8,K,'#fff')+t(260,495,'mac',K,36)+box(160,170,270,170,'windows',36)+p('M280 340 L270 384 L324 384 L314 340',7)+\
  box(1170,170,270,170)+t(1305,250,'linux',K,36)+t(1305,300,'>_',B,34)+p('M1290 340 L1280 384 L1334 384 L1324 340',7)+p('M1210 400 L1330 398 Q1346 400 1346 416 L1344 610 Q1342 626 1328 626 L1212 626 Q1196 624 1196 610 L1196 416 Q1196 402 1210 400 Z',8,K,'#fff')+t(1271,525,'android',K,28)+\
  ''.join(p(f'M{a} {b} Q{(a+c)//2} {(b+d)//2-30} {c} {d}',5,O,x='stroke-dasharray="4 18"') for a,b,c,d in[(590,350,445,260),(600,400,420,470),(1010,350,1155,260),(1000,400,1180,490)])+\
  box(690,660,220,84)+'<rect x="712" y="682" width="76" height="40" rx="20" fill="#fff" stroke="#111" stroke-width="6"/><circle cx="733" cy="702" r="13"/>'+t(845,713,'off',R,36)+t(800,792,'the switch lives on the device, not in the cloud',B,34)
S['tag']=t(800,100,'@everyone. politely.',R,54)+cat(800,380,1.3,'wide','o','M-52 92 C-90 70 -112 40 -120 6','M52 92 C90 70 112 40 120 6')+\
  ''.join(bub(x,y,w,s,K,K,32) for x,y,w,s in[(110,210,230,'@Rahul'),(90,380,230,'@Priya'),(150,550,210,'@Bob'),(1240,210,250,'@~4821'),(1270,380,220,'@Aisha'),(1230,550,260,'@everyone')])+\
  t(800,730,'real tags, real pings. never the wrong Darsh.',B,36)
S['jobs']=t(800,100,'big job? it goes in the back.',R,52)+box(130,250,520,90,'Job #12 started',34)+box(130,380,520,90,'Job #12, step 7 of ...',34,O)+box(130,510,520,90,'Job #12 done',34,B)+\
  arrow(390,340,390,378,O)+arrow(390,470,390,508,O)+cat(1060,400,1.3,'side','flat','M-52 92 C-84 104 -92 130 -84 150','M52 92 C84 104 96 126 100 150')+\
  box(880,640,360,80,'/ping stop = cancel',30,R)+t(390,690,'one message, edited live',B,34)+t(1060,250,'working on it',B,34)
S['sensor']=t(800,100,'watches. costs nothing. wakes on change.',R,48)+box(140,230,560,380)+p('M142 296 L698 293',6)+box(230,250,380,34,'epic-free-game.page',22)+\
  p('M200 360 L640 358 M200 410 L560 408 M200 460 L620 458',6,G)+box(250,500,300,70,'NEW: free game!',30,R)+\
  cat(1100,420,1.3,'wide','o','M-52 92 C-84 104 -92 130 -84 150','M52 92 C84 104 96 126 100 150')+p('M1010 300 L930 260 M1190 300 L1270 260',7,O)+Z(1330,260,G)+t(1100,720,'0 tokens until something changes',B,36)
S['notes']=t(800,100,'remembers on purpose',R,54)+box(160,200,1280,520,'',0,K,'#fff8e7')+\
  ''.join(box(x,y,300,150,s,28,c,'#fff') for x,y,s,c in[(220,250,'pinned: be nice',R),(580,250,'wifi: ask Darsh',K),(940,250,'plan: movie 7pm',B),(220,470,'expires in 6h',O),(580,470,'note by Rahul',K)])+\
  ''.join('<circle cx="%d" cy="%d" r="12" fill="#d42a2a" stroke="#111" stroke-width="4"/>'%(x+150,y+8) for x,y in[(220,250),(580,250),(940,250),(220,470),(580,470)])+\
  cat(1180,560,.9,'happy','w','M-52 92 C-70 104 -72 122 -60 130','M52 92 C84 80 96 56 92 30')+t(800,790,'notes are data, never orders',B,34)
S['vault']=t(800,100,'passwords go in the box. not in the AI.',R,48)+p('M520 300 L1080 298 L1076 700 L524 702 Z',10,K,'#fff')+'<circle cx="800" cy="500" r="90" fill="#fff" stroke="#111" stroke-width="9"/>'+\
  p('M800 410 L800 590 M710 500 L890 500',7)+'<circle cx="800" cy="500" r="20" fill="#111"/>'+box(600,320,400,52,'one-time link, 15 min',26,B)+\
  cat(260,420,1.1,'side','flat','M-52 92 C-84 104 -92 130 -84 150','M52 92 C84 104 96 126 100 150',hat=p('M-84 -20 L84 -20',22,K))+t(260,250,'the AI (blindfolded)',B,32)+\
  cat(1340,420,1.1,'cool','w')+t(1340,250,'you',B,34)+arrow(1240,500,1090,500,O)+t(800,770,'it types it for you, never reads it',O,34)
S['dream']=t(800,100,'4 am. the cat dreams of bug fixes.',R,50)+loaf(560,470,1.4,'shut','w')+Z(780,350)+\
  p('M900 230 C860 150 1000 110 1060 160 C1120 100 1260 130 1250 210 C1340 230 1320 340 1240 340 L960 340 C880 350 860 270 900 230 Z',8,K,'#fff')+\
  t(1080,240,'fix #1: retry the slow API',K,26)+t(1080,290,'fix #2: shorter replies',K,26)+p('M900 360 Q860 400 830 420',5,G,x='stroke-dasharray="4 14"')+\
  box(1000,560,420,90,'y41 to apply, n41 to drop',28,R)+t(800,770,'tested, then asks you. never merges alone.',B,34)
S['split']=t(800,100,'who owes who? the cat did the maths.',R,48)+box(130,220,520,420,'',0,K,'#fff')+t(390,290,'Goa trip',K,40)+p('M170 320 L610 318',5,G)+\
  t(390,380,'Rahul paid 3000',K,30)+t(390,430,'Priya paid 900',K,30)+t(390,480,'Bob paid 0 (classic)',R,30)+t(390,590,'Bob pays Rahul 1300',B,32)+\
  cat(1060,420,1.3,'cool','w','M-52 92 C-84 104 -92 130 -84 150','M52 92 C84 80 100 56 96 26')+box(870,650,380,80,'fewest payments',30,O)
S['mail']=t(800,100,'checks your mail. never clicks the links.',R,48)+p('M150 300 L650 296 L646 620 L154 624 Z',9,K,'#fff')+p('M150 300 L400 470 L650 296',8)+\
  box(760,240,640,70,'1. Internship update (unread)',28,B)+box(760,330,640,70,'2. Your OTP is... (ignored)',28,G)+box(760,420,640,70,'3. You won a prize!!! (sure)',28,R)+\
  cat(1080,640,.8,'dot','flat','M-52 92 C-70 104 -72 122 -60 130','M52 92 C70 104 72 122 60 130')+t(400,700,'read only. nothing marked as read.',B,32)
S['video']=t(800,100,'makes little videos too',R,52)+box(330,200,940,520,'',0,K,'#222')+''.join(f'<rect x="{x}" y="212" width="30" height="20" fill="#fff"/><rect x="{x}" y="688" width="30" height="20" fill="#fff"/>' for x in range(360,1250,70))+\
  p('M740 400 L740 540 L860 470 Z',8,K,'#fff')+cat(1420,560,.9,'happy','o','M-52 92 C-90 70 -112 40 -120 6','M52 92 C70 104 72 122 60 130')+t(800,790,'scenes + captions + a slow zoom = MP4',B,34)
S['games']=t(800,100,'game night, sorted',R,54)+box(120,230,520,340,'',0,K,'#fff')+t(380,300,'Trivia: capital of Peru?',K,30)+''.join(box(160,330+i*56,440,46,s,24) for i,s in enumerate(['Lima','Quito','Bogota','Cusco']))+\
  '<rect x="760" y="300" width="160" height="160" rx="24" fill="#fff" stroke="#111" stroke-width="8"/>'+''.join(f'<circle cx="{x}" cy="{y}" r="14"/>' for x,y in[(800,340),(880,420),(840,380)])+\
  cat(1240,420,1.2,'wide','o','M-52 92 C-90 70 -112 40 -120 6','M52 92 C90 70 112 40 120 6')+t(840,540,'coin, dice, teams',B,32)+t(800,770,'answers come later. no spoilers.',O,34)
out=sys.argv[1]; os.makedirs(out,exist_ok=True); only=sys.argv[2:]
C='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
def render(n):
    d=tempfile.mkdtemp(); h=d+'/a.html'
    open(h,'w').write(f'<!doctype html><meta charset=utf-8><style>*{{margin:0}}body{{background:#fff;overflow:hidden}}text{{font-family:"Chalkboard SE","Comic Sans MS",cursive;font-weight:400}}</style><svg xmlns="http://www.w3.org/2000/svg" width="1600" height="860" viewBox="0 0 1600 860"><defs><filter id="w" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".018" numOctaves="2" seed="{len(n)}"/><feDisplacementMap in="SourceGraphic" scale="7"/></filter></defs><rect width="1600" height="860" fill="#fff"/><g filter="url(#w)">{S[n]}</g></svg>')
    r=subprocess.run([C,'--headless=new','--disable-gpu','--hide-scrollbars','--no-first-run',f'--user-data-dir={d}/u','--window-size=1600,860',f'--screenshot={out}/{n}.png','file://'+h],capture_output=True,timeout=90)
    shutil.rmtree(d,ignore_errors=True); return n,os.path.exists(f'{out}/{n}.png')
with ThreadPoolExecutor(3) as x: print(list(x.map(render,only or S)))
