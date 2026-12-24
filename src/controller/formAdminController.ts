import type { NextFunction, Request, Response } from "express";
import { randomInt } from "node:crypto";
import sendSms from "../helper/sendSms";
import redisClient from "../helper/redisServer";
import bcrypt from "bcryptjs";
import JWT from "jsonwebtoken";
import FormAdmin from "../models/FormAdmin";
import FormPage from "../models/formPageSchema";
import FormdataLeads from "../models/formSendSchema";
import { deleteImage } from "../helper/deleteImage";
import mongoose from "mongoose";
import { emailQueue } from "../queues/email.queue";
import ExcelJS from "exceljs";
import FormPackage from "../models/packageForm";
import { Admin } from "openai/resources";
import axios from "axios";
import "dotenv/config";
import { sendAutoMesageWhatsapp } from "../helper/whatsapp/whatsappClient";


export const SendOtpFormAdmin = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { phone, password, name } = req.body;

    if (
      !name ||
      !phone ||
      !password ||
      typeof phone !== "string" ||
      typeof password !== "string"
    ) {
      return res.status(400).json({
        success: false,
        message: "Name ,Phone and password are required.",
      });
    }

    // 2. Length validation
    if (phone.length > 12 || password.length > 128) {
      return res.status(400).json({
        success: false,
        message: "One or more fields exceed the allowed length.",
      });
    }

    // 3. Phone validation (India)
    if (!/^[6-9]\d{9}$/.test(phone)) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid 10-digit mobile number.",
      });
    }

    // 4. Password validation
    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters long.",
      });
    }

    // 5. Business name validation

    // 6. Check existing client
    const alreadyExists = await FormAdmin.findOne({ phone });

    if (alreadyExists) {
      return res.status(409).json({
        success: false,
        message: "An account with this Phone Number already exists.",
      });
    }

    // 7. Generate OTP
    const otp = randomInt(100000, 1000000).toString();

    const cacheKey = `form-client-verify:${phone}`;

    // 8. Save OTP in Redis for 5 minutes
    await redisClient.set(cacheKey, otp, {
      EX: 300,
    });

    // 9. Send OTP using Authkey
    const smsResult = await sendSms(phone, otp);

    if (!smsResult.success) {
      await redisClient.del(cacheKey);

      return res.status(502).json({
        success: false,
        message: "Unable to send OTP. Please try again.",
      });
    }

    // 10. Success response
    return res.status(200).json({
      success: true,
      message: "OTP sent successfully.",
    });
  } catch (error) {
    next(error);
  }
};

export const verifyOtpFormAdmin = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { name, phone, password, otp } = req.body;
    if (!name || !phone || !password || !otp) {
      return res.status(400).json({
        success: false,
        message: "Name ,Email, password  and Otp are required.",
      });
    }

    if (phone.length > 12 || name.length > 50 || password.length > 128) {
      return res.status(400).json({
        success: false,
        message: "One or more fields exceed the allowed length.",
      });
    }

    if (password.length < 5) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters long.",
      });
    }

    const alreadyExists = await FormAdmin.findOne({ phone });

    if (alreadyExists) {
      return res.status(409).json({
        success: false,
        message: "An account with this Phone Number already exists.",
      });
    }

    const cacheKey = `form-client-verify:${phone}`;

    const getOtp = await redisClient.get(cacheKey);

    if (!getOtp) {
      return res.status(409).json({
        success: false,
        message: "Expired Otp.",
      });
    }
    if (getOtp.toString() !== otp.toString()) {
      return res.status(409).json({
        success: false,
        message: "Invalied Otp.",
      });
    }

    const hashPassword = await bcrypt.hash(password, 10);

    const defaulePackage = await FormPackage.findOne({ defaultPackage: true });

    const expiredDate = new Date();
    expiredDate.setMonth(expiredDate.getMonth() + 2);

    await FormAdmin.create({
      name,
      phone,
      password: hashPassword,
      selectPackage: defaulePackage._id,
      expiredDate,
    });

    await redisClient.del(cacheKey);
    return res.status(201).json({
      success: true,
      message: "Client Created",
    });
  } catch (error) {
    next(error);
  }
};

export const loginFormAdmin = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { phone, password } = req.body;

    if (!phone || !password) {
      return res.status(400).json({
        success: false,
        message: "Phone and password are required.",
      });
    }

    if (!/^[6-9]\d{9}$/.test(phone)) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid 10-digit mobile number.",
      });
    }

    const findClient = await FormAdmin.findOne({ phone }).select("+password");

    if (!findClient) {
      return res.status(401).json({
        success: false,
        message: "Invalid phone or password.",
      });
    }

    const comparePassword = await bcrypt.compare(password, findClient.password);

    if (!comparePassword) {
      return res.status(401).json({
        success: false,
        message: "Invalid phone or password.",
      });
    }

    const token = JWT.sign({ id: findClient._id }, process.env.JWT_SECRET!, {
      expiresIn: "90d",
    });

    res.cookie("form_admin_token", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
      maxAge: 90 * 24 * 60 * 60 * 1000,
      path: "/",
    });

    return res.status(200).json({
      success: true,
      message: "Login successful.",
    });
  } catch (error) {
    console.log(error);
    next(error);
  }
};

export const logout = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    res.clearCookie("form_admin_token", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
      path: "/",
    });

    return res.status(200).json({
      success: true,
      message: "Logout successfully",
    });
  } catch (error) {
    next(error);
  }
};

export const verifyForm_Admin = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const client = req.form;

    return res.status(200).json({ success: true, client });
  } catch (error) {
    next(error);
  }
};

export const createForm = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const files = req.files as {
    logo?: Express.Multer.File[];
    banner?: Express.Multer.File[];
  };

  const imagepath = files.banner?.[0]?.filename
    ? `/uploads/${files.banner[0].filename}`
    : null;

  const logopath = files.logo?.[0]?.filename
    ? `/uploads/${files.logo[0].filename}`
    : null;
  try {
    const user = req.form as any;

    const {
      title,
      description,
      fields: rawFields,
      leadEmail,
      status,
      formcolors,
      consents,
    } = req.body;

    // Validate title
    if (!title?.trim()) {
      if (imagepath) deleteImage(imagepath);
      if (logopath) deleteImage(logopath);

      return res.status(400).json({
        success: false,
        message: "Title is required",
      });
    }

    // Parse multipart JSON fields
    let fields;

    try {
      fields =
        typeof rawFields === "string" ? JSON.parse(rawFields) : rawFields;
    } catch {
      if (imagepath) deleteImage(imagepath);
      if (logopath) deleteImage(logopath);

      return res.status(400).json({
        success: false,
        message: "Invalid fields or settings JSON",
      });
    }

    // Validate parsed data
    if (!Array.isArray(fields)) {
      if (imagepath) deleteImage(imagepath);
      if (logopath) deleteImage(logopath);

      return res.status(400).json({
        success: false,
        message: "Fields must be an array",
      });
    }

    // Find admin
    const formAdmin = await FormAdmin.findById(user._id);

    if (!formAdmin) {
      if (imagepath) deleteImage(imagepath);
      if (logopath) deleteImage(logopath);

      return res.status(401).json({
        success: false,
        message: "User not found",
      });
    }

    // Check form page limit
    // if (formAdmin.formpageLimit <= formAdmin.formPage.length) {
    //   if (imagepath) deleteImage(imagepath);
    //   if (logopath) deleteImage(logopath);

    //   return res.status(403).json({
    //     success: false,
    //     message: "Form page limit full",
    //   });
    // }

    // Generate unique slug
    const slug = `${title
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")}-${Date.now()}`;

    console.log(formcolors);
    console.log(consents);
    const formCreateData = await FormPage.create({
      title: title.trim(),
      slug,
      description,
      leadEmail,
      bannerImage: imagepath,
      logo: logopath,
      status: status || "draft",
      createdBy: formAdmin._id,
      formcolors: JSON.parse(formcolors),
      consents: JSON.parse(consents),
      fields,
    });

    // Add form ID to admin
    formAdmin.formPage.push(formCreateData._id);
    await formAdmin.save();

    return res.status(201).json({
      success: true,
      message: "Form created successfully",
      formCreateData: {
        title: formCreateData.title,
        _id: formCreateData._id,
      },
    });
  } catch (error) {
    if (imagepath) deleteImage(imagepath);
    if (logopath) deleteImage(logopath);
    next(error);
  }
};

export const getMyForm = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const formId = req.params.id;
    const user = req.form as any;

    const formPage = await FormPage.findOne({
      _id: formId,
      createdBy: user._id,
    });

    if (!formPage) {
      return res
        .status(401)
        .json({ success: false, message: "Form Page not found" });
    }

    return res.status(200).json({ success: true, formPage });
  } catch (error) {
    next(error);
  }
};

export const updateForm = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const files = req.files as {
    logo?: Express.Multer.File[];
    banner?: Express.Multer.File[];
  };

  const newImagePath = files.banner?.[0]?.filename
    ? `/uploads/${files.banner[0].filename}`
    : null;

  const logopath = files.logo?.[0]?.filename
    ? `/uploads/${files.logo[0].filename}`
    : null;

  try {
    const formId = req.params.id;
    const user = req.form as any;

    const {
      title,
      description,
      fields: rawFields,
      leadEmail,
      status,
      removeBanner,
      formcolors,
      consents,
    } = req.body;

    // Validate title
    if (!title?.trim()) {
      if (newImagePath) deleteImage(newImagePath);
      if (logopath) deleteImage(logopath);

      return res.status(400).json({
        success: false,
        message: "Title is required",
      });
    }

    // Find form
    const formPage = await FormPage.findOne({
      _id: formId,
      createdBy: user._id,
    });

    if (!formPage) {
      if (newImagePath) deleteImage(newImagePath);
      if (logopath) deleteImage(logopath);

      return res.status(404).json({
        success: false,
        message: "Form Page not found",
      });
    }

    // Parse JSON fields
    let fields;

    try {
      fields =
        typeof rawFields === "string" ? JSON.parse(rawFields) : rawFields;
    } catch {
      if (newImagePath) deleteImage(newImagePath);
      if (logopath) deleteImage(logopath);

      return res.status(400).json({
        success: false,
        message: "Invalid fields or settings JSON",
      });
    }

    // Validate fields
    if (!Array.isArray(fields)) {
      if (newImagePath) deleteImage(newImagePath);
      if (logopath) deleteImage(logopath);

      return res.status(400).json({
        success: false,
        message: "Fields must be an array",
      });
    }

    const oldImagePath = formPage.bannerImage;

    formPage.title = title.trim();
    formPage.description = description || "";
    formPage.fields = fields;
    formPage.leadEmail = leadEmail;
    formPage.status = status || "draft";
    ((formPage.formcolors = JSON.parse(formcolors)),
      (formPage.consents = JSON.parse(consents)));
    // Banner handling
    if (logopath) {
      formPage.logo && (await deleteImage(formPage.logo));
      formPage.logo = logopath;
    }
    if (newImagePath) {
      // New image uploaded: replace old image
      formPage.bannerImage = newImagePath;
    } else if (removeBanner === "true" || removeBanner === true) {
      // User requested banner removal
      formPage.bannerImage = null;
    }

    // Save database first
    await formPage.save();

    // Delete old image only after successful database update
    if (oldImagePath && oldImagePath !== formPage.bannerImage) {
      deleteImage(oldImagePath);
    }

    return res.status(200).json({
      success: true,
      message: "Form Updated",
      formCreateData: {
        _id: formPage._id,
        title: formPage.title,
        description: formPage.description,
        slug: formPage.slug,
        status: formPage.status,
        bannerImage: formPage.bannerImage,
        fields: formPage.fields,
        settings: formPage.settings,
      },
    });
  } catch (error) {
    // Remove newly uploaded image if update fails
    if (newImagePath) {
      deleteImage(newImagePath);
    }
    if (logopath) {
      deleteImage(logopath);
    }

    next(error);
  }
};

export const getAllForm = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const user = req.form as any;

    const allForms = await FormPage.find({ createdBy: user._id }).select(
      "title description bannerImage status media slug  submitCount",
    );

    return res.status(200).json({ success: true, allForms });
  } catch (error) {
    next(error);
  }
};

export const deleteForm = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const formId = req.params.id;
    const user = req.form as any;

    const formAdmin = await FormAdmin.findById(user._id);

    if (!formAdmin) {
      return res.status(401).json({
        success: false,
        message: "User not found",
      });
    }

    // Find form owned by this admin
    const deleteFormData = await FormPage.findOne({
      _id: formId,
      createdBy: user._id,
    });

    if (!deleteFormData) {
      return res.status(404).json({
        success: false,
        message: "Form not found",
      });
    }

    // Delete form
    await deleteFormData.deleteOne();

    // Remove form reference from admin
    formAdmin.formPage = formAdmin.formPage.filter(
      (item) => item.toString() !== formId,
    );

    await formAdmin.save();

    // Delete banner image if available
    if (deleteFormData.bannerImage) {
      await deleteImage(deleteFormData.bannerImage);
    }

    return res.status(200).json({
      success: true,
      message: "Form deleted successfully",
    });
  } catch (error) {
    next(error);
  }
};

const VALID_STATUSES = ["new", "read", "archived"] as const;

export const getFormLeads = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const formId = req.params.id;
    const user = req.form as any;

    // 1. Check form ownership
    const formPage = await FormPage.findOne({
      _id: formId,
      createdBy: user._id,
    });

    if (!formPage) {
      return res.status(404).json({
        success: false,
        message: "Form page not found",
      });
    }

    // 2. Pagination
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const skip = (page - 1) * limit;

    // 3. Status filter
    const status = req.query.status as string | undefined;

    if (status && !VALID_STATUSES.includes(status as any)) {
      return res.status(400).json({
        success: false,
        message: "Invalid status",
        allowedStatuses: VALID_STATUSES,
      });
    }

    // 4. Build filter
    const filter: Record<string, any> = {
      formId: formPage._id,
      userId: user._id,
    };

    if (status) {
      filter.status = status;
    }

    // 5. Fetch leads and total count
    const [leads, total] = await Promise.all([
      FormdataLeads.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),

      FormdataLeads.countDocuments(filter),
    ]);

    // 6. Pagination details
    const totalPages = Math.ceil(total / limit);

    return res.status(200).json({
      success: true,
      message: "Form leads fetched successfully",
      data: leads,
      pagination: {
        total,
        page,
        limit,
        totalPages,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
      },
    });
  } catch (error) {
    next(error);
  }
};




export const deleteLead = async( req: Request,res: Response,next: NextFunction,)=>{
try {
  const leadId = req.params.id;
const user = req.form as any;
  const lead = await FormdataLeads.findOne({_id:leadId,userId:user._id})
  if(!lead){
    return res.status(401).json({success:false,message:"Lead not found"})
  }
  const formAd= await  FormPage.findById(lead.formId)
  if(!formAd){
    
    return res.status(401).json({success:false,message:"Lead not found"})
  }
if(formAd.submitCount){

  formAd.submitCount--
  await formAd.save()
}
   await lead.deleteOne()

return res.status(200).json({success:true,message:"Lead Deleted"})

} catch (error) {
  next(error)
}
}





export const getForm = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { slug } = req.params;

    const formData = await FormPage.findOne({ slug });
    if (!formData) {
      return res
        .status(401)
        .json({ success: false, message: "Form data not Found" });
    }
    return res.status(200).json({ success: true, formData });
  } catch (error) {
    next(error);
  }
};


const sendThankYouWhatsApp = async (mobile: string,AUTHKEY_WHATSAPP_TEMPLATE_ID:string) => {
  try {
    const response = await fetch(
  "https://console.authkey.io/restapi/requestjson.php",
  {
    method: "POST",
    headers: {
      Authorization: `Basic ${process.env.AUTHKEY_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      country_code: "91",
      mobile,
      wid: AUTHKEY_WHATSAPP_TEMPLATE_ID,
      type: "text",
    }),
  }
);

const data = await response.json();

console.log("Authkey Status:", response.status);
console.log("Authkey Response:", data);

if (!response.ok) {
  throw new Error(JSON.stringify(data));
}

return data;
  } catch (error: any) {
    console.error(
      "WhatsApp Error:",
      error.response?.data || error.message
    );

    throw error;
  }

};






export const SubmitedForm = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { formId, submissionData } = req.body;
    const userAgent = req.headers["user-agent"];
    const ipAddress = req.ip;

    const formPage = await FormPage.findById(formId);

    const email = Object.entries(submissionData).find(([key]) =>
      key.toLowerCase().includes("email"),
    )?.[1] as string;

       

    await FormdataLeads.create({
      formId: formPage._id,
      userId: formPage.createdBy,
      submissionData,
      userAgent,
      ipAddress,
    });


   
     

   const emailJobs = [];

if (email) {
  emailJobs.push(
    emailQueue.add("send-email", {
      to: email,
      submissionData: null,
    })
  );
}

if (formPage.leadEmail?.trim()) {
  emailJobs.push(
    emailQueue.add("send-email-to-client", {
      to: formPage.leadEmail.trim(),
      submissionData: JSON.stringify(submissionData),
    })
  );
}

const results = await Promise.allSettled(emailJobs);

     
  //   if(formPage.whatsappval.wid_id && formPage.whatsappval.sendKey){
  //     if(submissionData[formPage.whatsappval.sendKey]){
  //       // await sendThankYouWhatsApp(submissionData[formPage.whatsappval.sendKey], formPage.whatsappval.wid_id )
  //  const message=formPage.whatsappval.wid_id
 
  //       await sendAutoMesageWhatsapp(submissionData[formPage.whatsappval.sendKey] as string ,message)
  //     }
  //   }

// const guestNumber = Object.entries(submissionData).find(
//   ([key]) => key.toLowerCase().includes("guest number")
// )?.[1];

//  if (guestNumber) {
//   await sendThankYouWhatsApp(String(guestNumber));
// }

    

    formPage.submitCount++;

    await formPage.save();

    return res.status(201).json({ success: true, message: "Form Submited" });
  } catch (error) {
    next(error);
  }
};

export const GetDashboardData = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const user = req.form as any;
    const userId = user?._id;

    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized user",
      });
    }

    const objectUserId = new mongoose.Types.ObjectId(userId);

    // IST date range
    const now = new Date();

    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);

    const todayEnd = new Date(now);
    todayEnd.setHours(23, 59, 59, 999);

    // Last 7 days
    const sevenDaysAgo = new Date(todayStart);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);

    // Last 6 months
    const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);

    const [
      totalForms,
      publishedForms,
      draftForms,
      inactiveForms,

      totalLeads,
      todayLeads,
      newLeads,
      readLeads,
      archivedLeads,

      recentLeads,
      recentForms,
      weeklyStats,
      monthlyStats,
    ] = await Promise.all([
      // ---------------- FORMS ----------------

      FormPage.countDocuments({
        createdBy: objectUserId,
      }),

      FormPage.countDocuments({
        createdBy: objectUserId,
        status: "published",
      }),

      FormPage.countDocuments({
        createdBy: objectUserId,
        status: "draft",
      }),

      FormPage.countDocuments({
        createdBy: objectUserId,
        status: "inactive",
      }),

      // ---------------- LEADS ----------------

      FormdataLeads.countDocuments({
        userId: objectUserId,
      }),

      FormdataLeads.countDocuments({
        userId: objectUserId,
        createdAt: {
          $gte: todayStart,
          $lte: todayEnd,
        },
      }),

      FormdataLeads.countDocuments({
        userId: objectUserId,
        status: "new",
      }),

      FormdataLeads.countDocuments({
        userId: objectUserId,
        status: "read",
      }),

      FormdataLeads.countDocuments({
        userId: objectUserId,
        status: "archived",
      }),

      // ---------------- RECENT LEADS ----------------

      FormdataLeads.find({
        userId: objectUserId,
      })
        .populate("formId", "title slug")
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),

      // ---------------- RECENT FORMS ----------------

      FormPage.find({
        createdBy: objectUserId,
      })
        .select("title slug status createdAt")
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),

      // ---------------- WEEKLY CHART ----------------

      FormdataLeads.aggregate([
        {
          $match: {
            userId: objectUserId,
            createdAt: {
              $gte: sevenDaysAgo,
              $lte: now,
            },
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$createdAt",
                timezone: "Asia/Kolkata",
              },
            },
            total: {
              $sum: 1,
            },
          },
        },
        {
          $sort: {
            _id: 1,
          },
        },
      ]),

      // ---------------- MONTHLY CHART ----------------

      FormdataLeads.aggregate([
        {
          $match: {
            userId: objectUserId,
            createdAt: {
              $gte: sixMonthsAgo,
              $lte: now,
            },
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m",
                date: "$createdAt",
                timezone: "Asia/Kolkata",
              },
            },
            total: {
              $sum: 1,
            },
          },
        },
        {
          $sort: {
            _id: 1,
          },
        },
      ]),
    ]);

    // ---------------- WEEKLY DATA ----------------

    const weeklyMap = new Map(
      weeklyStats.map((item) => [item._id, item.total]),
    );

    const weeklyLabels: string[] = [];
    const weeklyData: number[] = [];

    for (let i = 6; i >= 0; i--) {
      const date = new Date(todayStart);
      date.setDate(date.getDate() - i);

      const key = [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0"),
      ].join("-");

      weeklyLabels.push(
        date.toLocaleDateString("en-IN", {
          day: "2-digit",
          month: "short",
        }),
      );

      weeklyData.push(weeklyMap.get(key) || 0);
    }

    // ---------------- MONTHLY DATA ----------------

    const monthlyMap = new Map(
      monthlyStats.map((item) => [item._id, item.total]),
    );

    const monthlyLabels: string[] = [];
    const monthlyData: number[] = [];

    for (let i = 5; i >= 0; i--) {
      const date = new Date(now.getFullYear(), now.getMonth() - i, 1);

      const key = [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
      ].join("-");

      monthlyLabels.push(
        date.toLocaleDateString("en-IN", {
          month: "short",
          year: "numeric",
        }),
      );

      monthlyData.push(monthlyMap.get(key) || 0);
    }

    // ---------------- RESPONSE ----------------

    return res.status(200).json({
      success: true,
      message: "Dashboard data fetched successfully",

      data: {
        stats: {
          totalForms,
          publishedForms,
          draftForms,
          inactiveForms,

          totalLeads,
          todayLeads,
          newLeads,
          readLeads,
          archivedLeads,
        },

        charts: {
          weeklyLeads: {
            labels: weeklyLabels,
            datasets: [
              {
                label: "Submissions",
                data: weeklyData,
                borderColor: "#6366f1",
                backgroundColor: "rgba(99,102,241,0.12)",
                fill: true,
                tension: 0.4,
              },
            ],
          },

          monthlyLeads: {
            labels: monthlyLabels,
            datasets: [
              {
                label: "Monthly Submissions",
                data: monthlyData,
                backgroundColor: "#6366f1",
                borderRadius: 6,
              },
            ],
          },

          leadStatus: {
            labels: ["New", "Read", "Archived"],
            datasets: [
              {
                label: "Leads",
                data: [newLeads, readLeads, archivedLeads],
                backgroundColor: ["#6366f1", "#10b981", "#f59e0b"],
                borderWidth: 0,
              },
            ],
          },

          formStatus: {
            labels: ["Published", "Draft", "Inactive"],
            datasets: [
              {
                label: "Forms",
                data: [publishedForms, draftForms, inactiveForms],
                backgroundColor: ["#10b981", "#f59e0b", "#94a3b8"],
                borderWidth: 0,
              },
            ],
          },
        },

        recentLeads,
        recentForms,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const getAllData = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const user = req.form as any;
    const userId = user?._id;
    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized user",
      });
    }
    const admin = await FormAdmin.findById(userId);
    if (!admin) {
      return res
        .status(401)
        .json({ success: false, message: "Admin not Found" });
    }

    return res.status(200).json({ success: true, admin });
  } catch (error) {
    next(error);
  }
};

export const GetXlData = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const FormPageId = req.params.id;
    const user = req.form as any;
    const userId = user?._id;

    const formpage = await FormPage.findOne({
      _id: FormPageId,
      createdBy: userId,
    });

    if (!formpage) {
      return res.status(404).json({
        success: false,
        message: "Form not found",
      });
    }

    const allLeads = await FormdataLeads.find({
      formId: formpage._id,
      userId,
    })
      .sort({ createdAt: -1 })
      .lean();

    const workbook = new ExcelJS.Workbook();

    const worksheet = workbook.addWorksheet("Form Leads");

    // Get all dynamic submission field names
    const dynamicFields = new Set<string>();

    allLeads.forEach((lead: any) => {
      Object.keys(lead.submissionData || {}).forEach((key) => {
        dynamicFields.add(key);
      });
    });

    // Excel columns
    const columns = [
      { header: "S.No", key: "sno", width: 10 },
      { header: "Lead ID", key: "leadId", width: 28 },
      ...Array.from(dynamicFields).map((field) => ({
        header: field,
        key: field,
        width: 25,
      })),
      { header: "Status", key: "status", width: 15 },
      { header: "IP Address", key: "ipAddress", width: 20 },
      { header: "User Agent", key: "userAgent", width: 40 },
      { header: "Created At", key: "createdAt", width: 25 },
      { header: "Updated At", key: "updatedAt", width: 25 },
    ];

    worksheet.columns = columns;

    // Add lead data
    allLeads.forEach((lead: any, index: number) => {
      const row: any = {
        sno: index + 1,
        leadId: lead._id.toString(),
        status: lead.status,
        ipAddress: lead.ipAddress || "",
        userAgent: lead.userAgent || "",
        createdAt: lead.createdAt
          ? new Date(lead.createdAt).toLocaleString()
          : "",
        updatedAt: lead.updatedAt
          ? new Date(lead.updatedAt).toLocaleString()
          : "",
      };

      Object.entries(lead.submissionData || {}).forEach(([key, value]) => {
        row[key] =
          value === null || value === undefined
            ? ""
            : typeof value === "object"
              ? JSON.stringify(value)
              : value;
      });

      worksheet.addRow(row);
    });

    worksheet.getRow(1).font = {
      bold: true,
      color: { argb: "FFFFFFFF" },
    };

    worksheet.getRow(1).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF2563EB" },
    };

    worksheet.views = [{ state: "frozen", ySplit: 1 }];

    // Download response
    const fileName = `${formpage._id}_leads.xlsx`;

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );

    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);

    await workbook.xlsx.write(res);

    res.end();
  } catch (error) {
    next(error);
  }
};

export const getPackages = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const packages = await FormPackage.find({ defaultPackage: false });
    return res.status(200).json({ success: true, packages });
  } catch (error) {
    next(error);
  }
};






export const PurchagePackage = async (req: Request,res: Response,next: NextFunction,) => {
  try {
    const { packageId, months } = req.body;
    const user = req.form as any;

    // Validate months
    const monthCount = Number(months);

    if (!packageId || !Number.isInteger(monthCount) || monthCount <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid package or months",
      });
    }

    const formAdmin = await FormAdmin.findById(user._id);

    if (!formAdmin) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const getPackage = await FormPackage.findById(packageId);

    if (!getPackage || !getPackage.active) {
      return res.status(404).json({
        success: false,
        message: "Package not found or inactive",
      });
    }

    // Calculate total amount
    const fullAmount = monthCount * Number(getPackage.price);

    if (Number(formAdmin.wallet_amount) < fullAmount) {
      return res.status(400).json({
        success: false,
        message: "Insufficient wallet balance",
      });
    }

  
    const isSamePackage =
      formAdmin.selectPackage?.toString() === getPackage._id.toString();

 

    const today = new Date();
     const currentExpiry = formAdmin.expiredDate ? new Date(formAdmin.expiredDate) : today;

    const startDate = isSamePackage && currentExpiry > today ? currentExpiry : today;

    
    const expiredDate = new Date(startDate);
    const originalDay = expiredDate.getDate();

    expiredDate.setDate(1);
    expiredDate.setMonth(expiredDate.getMonth() + monthCount);

 

    const lastDayOfMonth = new Date(
      expiredDate.getFullYear(),
      expiredDate.getMonth() + 1,
      0
    ).getDate();

    expiredDate.setDate(Math.min(originalDay, lastDayOfMonth));

    
    formAdmin.wallet_amount =
      Number(formAdmin.wallet_amount) - fullAmount;

    formAdmin.selectPackage = getPackage._id;
    formAdmin.expiredDate = expiredDate;

    await formAdmin.save();

    return res.status(200).json({
      success: true,
      message: isSamePackage
        ? "Package renewed successfully"
        : "Package purchased successfully",
     formAdmin
    });

  } catch (error) {
    next(error);
  }
};

