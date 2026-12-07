// Valores contabilísticos nunca passam por ponto flutuante durante as conversões.
const SCALE=100000000n;
export const CURRENCIES=['MZN','USD','EUR','ZAR','GBP'];
export const defaultRates={MZN:'1.00000000',USD:'63.50000000',EUR:'68.20000000',ZAR:'3.45000000',GBP:'79.10000000'};
export function cents(value) {
  const s=String(value??'').trim();
  if(!/^(0|[1-9]\d{0,13})(\.\d{1,2})?$/.test(s)) throw Error('INVALID_AMOUNT');
  const [i,d='']=s.split('.');return BigInt(i)*100n+BigInt(d.padEnd(2,'0'));
}
export function decimal(c){const n=BigInt(c);const sign=n<0n?'-':'';const v=n<0n?-n:n;return `${sign}${v/100n}.${String(v%100n).padStart(2,'0')}`;}
function scaled(x){const s=String(x);if(!/^(0|[1-9]\d{0,13})(\.\d{1,8})?$/.test(s))throw Error('INVALID_RATE');const [i,d='']=s.split('.');const v=BigInt(i)*SCALE+BigInt(d.padEnd(8,'0'));if(v<=0n)throw Error('INVALID_RATE');return v;}
export function convert(value,from,to,rates=defaultRates){
 if(!CURRENCIES.includes(from)||!CURRENCIES.includes(to))throw Error('UNSUPPORTED_CURRENCY');
 const n=cents(value)*scaled(rates[from]),den=scaled(rates[to]);const q=n/den,r=n%den;
 return decimal(q+(r*2n>=den?1n:0n));
}
export function rate(from,to,rates=defaultRates){return (Number(rates[from])/Number(rates[to])).toFixed(8);}
