import type { NextFunction, Request, Response } from "express";
import JWT from "jsonwebtoken"
import Client from "../models/clientModel";

export const VerifyClient = async(req:Request,res:Response,next:NextFunction)=>{
try {
  console.log("VerifyClient middleware called");

    console.log("Cookies:", req.cookies);

    const token = req.cookies?.client_token;

    console.log("Token:", token);
    
   const decode = await JWT.verify(token,process.env.JWT_SECRET!) as any
    console.log(decode,"decode")
  if(!decode || !decode?.id){
    throw new Error("Token not Found")
  }

   const client = await Client.findOne({_id:decode.id,active:true}).select("-reviews")

if(!client){
 throw new Error("Client not Found")
}
    req.user = client
    
    next()


} catch (error) {

    return res.status(500).json({
        success:false,message:"Invalid",error
    })
}
}