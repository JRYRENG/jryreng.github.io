import json, re, subprocess, sys, html
def num(s):
    s=s.replace(',','')
    m=re.match(r'([\d.]+)\s*(thousand|million|billion)?',s)
    if not m: return None
    v=float(m.group(1)); u=m.group(2)
    return int(v*{'thousand':1e3,'million':1e6,'billion':1e9}.get(u,1))
out=[]
for h in sys.argv[2:]:
    r=subprocess.run(["curl","-sS","-A","Mozilla/5.0","-H","Accept-Language: en-US","-b","CONSENT=YES+1",f"https://www.youtube.com/{h}/shorts"],capture_output=True,text=True)
    page=r.stdout
    items=re.findall(r'"accessibilityText":"((?:[^"\\]|\\.)*?), ([\d.,]+(?: thousand| million| billion)?) views? - play Short".{0,3000}?"videoId":"([\w-]{11})"',page)
    seen=set();n=0
    for t,v,vid in items:
        if vid in seen: continue
        seen.add(vid)
        t=json.loads('"'+t+'"')
        out.append({"channel":h,"title":t,"views":num(v),"url":f"https://www.youtube.com/shorts/{vid}"});n+=1
    print(f"{h:32s} {n}",file=sys.stderr)
json.dump(out,open(sys.argv[1],"w"),indent=0,ensure_ascii=False)
