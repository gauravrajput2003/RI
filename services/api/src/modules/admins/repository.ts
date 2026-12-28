import {lockCoinLedger,moveCoins,spendableSql} from '../coins/management.js';
import bcrypt from 'bcrypt';
import {sealPassword} from '../auth/password-recovery.js';
import { query,transaction } from '../../db/pool.js';
import { AppError } from '../../lib/errors.js';
import { userScopeCte } from '../authorization/scope.js';
import {PERMISSIONS} from '@fleet/shared-types';
const withoutTotal=(row:Record<string,unknown>)=>{const copy={...row};delete copy.total_count;return copy};

const adminScopeCte=`${userScopeCte}, actor AS (
  SELECT role FROM users WHERE id=$1
), admin_scope AS (
  SELECT candidate.id FROM users candidate JOIN user_scope s ON s.id=candidate.id CROSS JOIN actor
  WHERE candidate.role='ADMIN' AND candidate.id<>$1
    AND (actor.role='SUPER_ADMIN' OR (actor.role='ADMIN' AND candidate.owner_id=$1))
)`;

const eligibleAdminOwnerCte=`${userScopeCte}, actor AS (
  SELECT role FROM users WHERE id=$1
), eligible_owner AS (
  SELECT candidate.id FROM users candidate JOIN user_scope s ON s.id=candidate.id CROSS JOIN actor
  WHERE candidate.active=true AND candidate.role IN ('SUPER_ADMIN','ADMIN')
    AND ((actor.role='SUPER_ADMIN' AND (candidate.id=$1 OR candidate.role='ADMIN'))
      OR (actor.role='ADMIN' AND candidate.id=$1))
)`;

export interface AdminInput {username:string;password:string;name:string;mobile?:string;email:string;company?:string;website?:string;address?:string;coins:number;active:boolean;canViewPacketHealth?:boolean}
export type AdminUpdate=Partial<AdminInput>;

export async function listAdmins(actorId:string,search:string,page:number,pageSize:number){
  const result=await query(`${adminScopeCte}
    SELECT u.id,u.username,u.name,u.mobile,u.email,u.company,u.website,u.address,${spendableSql('u')} AS coins,u.active,u.can_view_packet_health,u.owner_id,
      owner.name AS owner_name,owner.email AS owner_email,u.created_at,u.updated_at,
      count(DISTINCT v.id)::int AS vehicle_count,count(DISTINCT assignment.device_id)::int AS device_count,
      count(*) OVER()::int AS total_count
    FROM users u JOIN admin_scope scope ON scope.id=u.id
    LEFT JOIN users owner ON owner.id=u.owner_id LEFT JOIN vehicles v ON v.owner_id=u.id AND v.deleted_at IS NULL
    LEFT JOIN vehicle_device_assignments assignment ON assignment.vehicle_id=v.id AND assignment.unassigned_at IS NULL
    WHERE u.id<>$1 AND u.role='ADMIN' AND ($2='%%' OR COALESCE(u.username,'') ILIKE $2 OR u.email ILIKE $2 OR COALESCE(u.name,'') ILIKE $2 OR COALESCE(u.mobile,'') ILIKE $2 OR COALESCE(u.company,'') ILIKE $2)
    GROUP BY u.id,owner.name,owner.email ORDER BY u.created_at DESC,u.id LIMIT $3 OFFSET $4`,
    [actorId,`%${search}%`,pageSize,(page-1)*pageSize]);
  return {rows:result.rows.map(withoutTotal),total:Number(result.rows[0]?.total_count??0)};
}

export const ownerOptions=(actorId:string)=>query(`${eligibleAdminOwnerCte}
  SELECT u.id,u.name,u.email,u.username FROM users u JOIN eligible_owner scope ON scope.id=u.id
  ORDER BY u.name NULLS LAST,u.email`,[actorId]);

export const clientOptions=(actorId:string)=>query(`${userScopeCte}
  SELECT u.id,u.name,u.email,u.username,u.owner_id FROM users u JOIN user_scope scope ON scope.id=u.id
  WHERE u.active=true AND u.role='CLIENT' ORDER BY u.name NULLS LAST,u.email`,[actorId]);

export async function createAdmin(actorId:string,input:AdminInput){
  const passwordHash=await bcrypt.hash(input.password,12);
  try{
    return await transaction(async client=>{
      await lockCoinLedger(client);
      const result=await client.query(`${eligibleAdminOwnerCte} INSERT INTO users(owner_id,username,email,password_hash,role,name,mobile,company,website,address,coins,active,password_recovery_ciphertext)
        SELECT id,$3,lower($4),$5,'ADMIN',$6,$7,$8,$9,$10,$11,$12,$13 FROM eligible_owner
        WHERE id=$2
        RETURNING id,owner_id,username,email,role,name,mobile,company,website,address,coins,active,created_at,updated_at`,
        [actorId,actorId,input.username.trim(),input.email.trim(),passwordHash,input.name.trim(),input.mobile||null,input.company||null,input.website||null,input.address||null,0,input.active,sealPassword(input.password)]);
      if(!result.rows[0])throw new AppError(403,'INVALID_OWNER','Owner is outside your authorized hierarchy');
      if(input.coins>0){await moveCoins(client,actorId,result.rows[0].id,input.coins);result.rows[0].coins=input.coins.toFixed(2)}
      return result.rows[0];
    });
  }catch(error){
    if(error&&typeof error==='object'&&'code' in error&&(error as {code:string}).code==='23505')throw new AppError(409,'ADMIN_EXISTS','Username or email already exists');
    throw error;
  }
}

export const setAdminActive=(actorId:string,id:string,active:boolean)=>query(`${adminScopeCte}
  UPDATE users u SET active=$3,updated_at=now() FROM admin_scope scope
  WHERE u.id=$2 AND u.id=scope.id
  RETURNING u.id,u.active,u.updated_at`,[actorId,id,active]);

export const findAdmin=(actorId:string,id:string)=>query(`${adminScopeCte}
  SELECT u.id,u.username,u.name,u.mobile,u.email,u.company,u.website,u.address,${spendableSql('u')} AS coins,u.active,u.can_view_packet_health,u.owner_id,
    owner.name AS owner_name,owner.email AS owner_email,u.created_at,u.updated_at
  FROM users u JOIN admin_scope scope ON scope.id=u.id LEFT JOIN users owner ON owner.id=u.owner_id
  WHERE u.id=$2`,[actorId,id]);

export async function updateAdmin(actorId:string,id:string,input:AdminUpdate){
  try{
    return await transaction(async client=>{
      await lockCoinLedger(client);
      const current=await client.query<{coins:string;owner_id:string}>(`${adminScopeCte} SELECT ${spendableSql('u')} AS coins,u.owner_id FROM users u JOIN admin_scope scope ON scope.id=u.id WHERE u.id=$2 FOR UPDATE OF u`,[actorId,id]);
      if(!current.rows[0])throw new AppError(404,'ADMIN_NOT_FOUND','Admin not found');
      const values:unknown[]=[actorId,id],assignments:string[]=[];
      const add=(column:string,value:unknown)=>{values.push(value);assignments.push(`${column}=$${values.length}`)};
      if(input.username!==undefined)add('username',input.username.trim());
      if(input.name!==undefined)add('name',input.name.trim());
      if(input.mobile!==undefined)add('mobile',input.mobile||null);
      if(input.email!==undefined)add('email',input.email.trim().toLowerCase());
      if(input.company!==undefined)add('company',input.company||null);
      if(input.website!==undefined)add('website',input.website||null);
      if(input.address!==undefined)add('address',input.address||null);

      if(input.canViewPacketHealth!==undefined){
        const actor=await client.query('SELECT role FROM users WHERE id=$1',[actorId]);
        if(actor.rows[0]?.role!=='SUPER_ADMIN')throw new AppError(403,'FORBIDDEN','Only the super-admin can change packet-health access');
        const before=(await client.query<{permission_key:string}>('SELECT permission_key FROM admin_permissions WHERE admin_id=$1 AND allowed=true ORDER BY permission_key',[id])).rows.map(row=>row.permission_key);
        await client.query('INSERT INTO admin_permissions(admin_id,permission_key,allowed) VALUES($1,$2,$3) ON CONFLICT(admin_id,permission_key) DO UPDATE SET allowed=EXCLUDED.allowed,updated_at=now()',[id,PERMISSIONS.packetHealthView,input.canViewPacketHealth]);
        const after=input.canViewPacketHealth?[...new Set([...before,PERMISSIONS.packetHealthView])].sort():before.filter(key=>key!==PERMISSIONS.packetHealthView);
        await client.query('INSERT INTO permission_change_audit(actor_id,admin_id,old_permissions,new_permissions) VALUES($1,$2,$3::jsonb,$4::jsonb)',[actorId,id,JSON.stringify(before),JSON.stringify(after)]);
        assignments.push('permissions_version=permissions_version+1');
        add('can_view_packet_health',input.canViewPacketHealth);
      }
      if(input.active!==undefined)add('active',input.active);
      if(input.password!==undefined){add('password_hash',await bcrypt.hash(input.password,12));add('password_recovery_ciphertext',sealPassword(input.password))}
      if(!assignments.length&&input.coins!==undefined)add('coins',input.coins);
      if(!assignments.length)throw new AppError(400,'EMPTY_UPDATE','At least one admin field is required');
      const result=await client.query(`${adminScopeCte} UPDATE users u SET ${assignments.join(',')},updated_at=now() FROM admin_scope scope WHERE u.id=$2 AND u.id=scope.id RETURNING u.id,u.owner_id,u.username,u.email,u.role,u.name,u.mobile,u.company,u.website,u.address,${spendableSql('u')} AS coins,u.active,u.can_view_packet_health,u.created_at,u.updated_at`,values);
      if(!result.rows[0])throw new AppError(404,'ADMIN_NOT_FOUND','Admin not found');
      if(input.password!==undefined)await client.query('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL',[id]);
      if(input.coins!==undefined){const delta=Math.round((input.coins-Number(current.rows[0].coins))*100)/100;if(delta!==0)await moveCoins(client,actorId,id,Math.abs(delta),delta>0?'DISTRIBUTED':'RECLAIMED');result.rows[0].coins=input.coins.toFixed(2)}
      return result.rows[0];
    });
  }catch(error){if(error&&typeof error==='object'&&'code'in error&&(error as {code:string}).code==='23505')throw new AppError(409,'ADMIN_EXISTS','Username or email already exists');throw error}
}

export async function deactivateAdmin(actorId:string,id:string){
  const result=await setAdminActive(actorId,id,false);
  if(!result.rows[0])throw new AppError(404,'ADMIN_NOT_FOUND','Admin not found');
  return result.rows[0];
}

export async function deleteAdmin(actorId:string,id:string){
  try{
    const result=await query(`${adminScopeCte}
      DELETE FROM users u USING admin_scope scope
      WHERE u.id=$2 AND u.id=scope.id
      RETURNING u.id`,[actorId,id]);
    if(!result.rows[0])throw new AppError(404,'ADMIN_NOT_FOUND','Admin not found');
  }catch(error){
    if(error&&typeof error==='object'&&'code'in error&&(error as {code:string}).code==='23503'){
      throw new AppError(409,'ADMIN_HAS_DEPENDENCIES','This admin has linked records. Transfer or remove those records before deleting the admin.');
    }
    throw error;
  }
}
