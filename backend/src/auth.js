import jwt from 'jsonwebtoken';
export function tokenFor(user){return jwt.sign({sub:user.id,email:user.email,name:user.full_name,role:user.role,country:user.country},process.env.JWT_SECRET,{expiresIn:'3h',issuer:'global-scale',algorithm:'HS256'});}
export function auth(req,res,next){try{const s=req.get('Authorization')||'';if(!s.startsWith('Bearer '))throw Error('missing token');req.user=jwt.verify(s.slice(7),process.env.JWT_SECRET,{issuer:'global-scale',algorithms:['HS256']});next();}catch{return res.status(401).json({error:'AUTH_REQUIRED'});}}
export const allow=(...roles)=>(req,res,next)=>roles.includes(req.user.role)?next():res.status(403).json({error:'FORBIDDEN'});
