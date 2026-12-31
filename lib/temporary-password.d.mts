export type PasswordRequirement = {id:string;label:string;met:boolean};
export function temporaryPasswordRequirements(password:string,confirm:string):PasswordRequirement[];
export function generateTemporaryPassword(randomValues?:(bytes:Uint8Array)=>Uint8Array):string;
