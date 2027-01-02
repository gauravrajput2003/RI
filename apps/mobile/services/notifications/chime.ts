import {createAudioPlayer} from 'expo-audio';

// Socket and push events share the foreground popup claim.
export function playVehicleChime(){
  try{
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const player=createAudioPlayer(require('../../assets/vehicle-chime.wav'));
    setTimeout(()=>player.release(),1500);
    player.play();
  }catch{
    // An unavailable audio device must not prevent the announcement.
  }
}
