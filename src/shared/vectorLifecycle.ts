export type VectorCloseMessage = {kind:'request';id:string;sessionId:string;dirty:boolean;names:string[];uncertain?:boolean} | {kind:'cancel';id:string}
