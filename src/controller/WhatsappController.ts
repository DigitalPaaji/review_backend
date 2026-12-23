import type { NextFunction, Request, Response } from "express";
import { connectWhatsApp, disconnectWhatsApp, getWhatsAppStatus } from "../helper/whatsapp/whatsappClient";
// import { connectWhatsApp, getWhatsAppQR, getWhatsAppStatus } from "../helper/whatsapp/whatsappClient";

export const connectWhatsAppController= async(req:Request,res:Response,next:NextFunction)=>{
try {
            const result = await connectWhatsApp();
         return res.status(200).json(result);
} catch (error) {
    next(error)
}
}

export const disconnectWhatsAppController= async(req:Request,res:Response,next:NextFunction)=>{
    try {
         await disconnectWhatsApp();
      res.json({ success: true });
    } catch (error) {
       next(error)   
    }
}

// export const getQrForConnect  = async(req:Request,res:Response,next:NextFunction)=>{
//     try {
//         const qr = getWhatsAppQR();
//          if (!qr) {
//                 return res.status(200).json({
//                     success: true,
//                     qr: null,
//                     message: "QR not generated yet",
//                 });
//             }
// return res.status(200).json({
//                 success: true,
//                 qr,
//             });
//     } catch (error) {
//         next(error)
//     }
// }

export const getStatusQr = async(req:Request,res:Response,next:NextFunction)=>{
    try {
         const status = await getWhatsAppStatus();
            
         return res.status(200).json({  success: true,
          ...status,})
    } catch (error) {
       next(error) 
    }
}