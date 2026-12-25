import {useMutation,useQueryClient} from '@tanstack/react-query';
import {LoaderCircle,Trash2} from 'lucide-react';
import {Modal} from '../../components/ui/Modal';
import {api,errorMessage} from '../../services/api/client';
import type {ManagedVehicle} from '../../types';

/** Confirmation dialog for the soft delete. Mount it only while a vehicle is chosen (give it key={vehicle.id}). */
export function DeleteVehicleModal({vehicle,onClose,onDeleted}:{vehicle:Pick<ManagedVehicle,'id'|'vehicle_number'|'imei'>;onClose:()=>void;onDeleted:(vehicle:Pick<ManagedVehicle,'id'|'vehicle_number'>)=>void}){
  const cache=useQueryClient();
  const remove=useMutation({
    mutationFn:()=>api.delete(`/fleet-vehicles/${vehicle.id}`),
    onSuccess:async()=>{
      // The vehicle table and its status counts share one query; the dashboard map list is refreshed too.
      await Promise.all([cache.invalidateQueries({queryKey:['managed-vehicles']}),cache.invalidateQueries({queryKey:['fleet']})]);
      onDeleted(vehicle);
    },
  });
  const pending=remove.isPending;
  return <Modal open title="Delete vehicle" onClose={()=>{if(!pending)onClose()}} className="delete-vehicle-dialog">
    <div className="delete-vehicle-body">
      <p>Delete this vehicle? It will be removed from the vehicle list, dashboard, map, reports and exports. Its location and trip history is kept.</p>
      <dl>
        <div><dt>Vehicle number</dt><dd>{vehicle.vehicle_number}</dd></div>
        <div><dt>IMEI</dt><dd>{vehicle.imei||'Unavailable'}</dd></div>
      </dl>
      {remove.isError&&<div className="inline-error" role="alert">{errorMessage(remove.error)}</div>}
      <div className="modal-actions">
        <button type="button" className="secondary-button" disabled={pending} onClick={onClose}>Cancel</button>
        <button type="button" className="button delete-vehicle-confirm" disabled={pending} onClick={()=>remove.mutate()}>
          {pending?<><LoaderCircle className="spin" aria-hidden="true"/>Deleting...</>:<><Trash2 aria-hidden="true"/>Delete</>}
        </button>
      </div>
    </div>
  </Modal>;
}
