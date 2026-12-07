import { expect, it } from 'vitest';
import { countCrossings } from './layout/route';
it('counts crossings like checking every pair (sweep line with Fenwick tree)', () => {
  let seed = 7; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let t = 0; t < 200; t++) {
    const lines = Array.from({ length: 12 }, () => { let x = Math.round(r()*20)*10, y = Math.round(r()*20)*10; const pts=[{x,y}]; for (let k=0;k<4;k++){ if(k%2) y=Math.round(r()*20)*10; else x=Math.round(r()*20)*10; pts.push({x,y}); } return pts; });
    let brute = 0;
    const seg = (pts: {x:number,y:number}[]) => pts.slice(1).map((p,i)=>[pts[i],p] as const);
    for (let i=0;i<lines.length;i++) for (let j=0;j<lines.length;j++) if (i!==j) for (const [a,b] of seg(lines[i])) for (const [c,d] of seg(lines[j])) {
      if (Math.abs(a.y-b.y)<0.5 && Math.abs(a.x-b.x)>=0.5 && Math.abs(c.x-d.x)<0.5 && Math.abs(c.y-d.y)>=0.5) {
        const x0=Math.min(a.x,b.x), x1=Math.max(a.x,b.x), y0=Math.min(c.y,d.y), y1=Math.max(c.y,d.y);
        if (c.x > x0+0.5 && c.x < x1-0.5 && a.y > y0+0.5 && a.y < y1-0.5) brute++;
      }
    }
    expect(countCrossings(lines)).toBe(brute);
  }
});
