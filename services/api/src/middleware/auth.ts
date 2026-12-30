import {activeSession} from '../modules/auth/service.js';
import type {NextFunction,Request,Response} from 'express'; import jwt from 'jsonwebtoken'; import {env} from '../config/env.js'; import {AppError} from '../lib/errors.js'; import type {Role} from '@fleet/shared-types';
import {query} from '../db/pool.js';
export interface AuthRequest extends Request { user?:{id:string;role:Role} }
export const authenticate=async(req:AuthRequest,_res:Response,next:NextFunction)=>{
 const unauthorized=()=>new AppError(401,'UNAUTHORIZED','Authentication required');
 const token=req.header('authorization')?.replace(/^Bearer\s+/i,'');
 if(!token)return next(unauthorized());
 let claims;
 try{claims=jwt.verify(token,env.JWT_SECRET);}catch{return next(unauthorized());}
 if(typeof claims!=='object'||typeof claims.id!=='string')return next(unauthorized());
 try{
  if(claims.sid&&!await activeSession(claims.id,claims.sid))return next(unauthorized());
  const account=(await query<{id:string;role:Role}>('SELECT id,role FROM users WHERE id=$1 AND active=true',[claims.id])).rows[0];
  if(!account)return next(unauthorized());
  req.user={id:account.id,role:account.role};
  next();
 }catch(error){next(error);}
};
export const authorize=(...roles:Role[])=>(req:AuthRequest,_res:Response,next:NextFunction)=>!req.user||!roles.includes(req.user.role)?next(new AppError(403,'FORBIDDEN','Insufficient permission')):next();
