// API giả tối thiểu (cổng 3999) cho uiux-p1-shots.mjs: dựng web bằng NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:3999/api API_BASE_URL=http://127.0.0.1:3999/api next dev -p 3112.
import http from 'node:http';
const offer=(id,price,size)=>({productId:`p-${id}`,slug:`refill-${id}`,name:`Refill ${id} ${size}`,thumbnail:null,variationId:`v-${id}`,price,compareAt:null,sizeLabel:size,inStock:true,tubu:true});
const bottle=(id,n)=>({productId:`b-${id}`,slug:`chai-${id}`,name:n,thumbnail:null,price:68000,compareAt:null,sizeLabel:'500ml',inStock:true});
const names=['Nước rửa chén Fuwa3e 500ml','Nước lau sàn Fuwa3e 500ml','Nước giặt Fuwa3e 1L','Nước rửa tay Fuwa3e 500ml','Gel rửa chén cho máy Fuwa3e 500ml','Nước xả vải Fuwa3e 1L','Nước lau kính Fuwa3e 500ml'];
const LANDING={enabled:true,pairs:names.map((n,i)=>({bottle:bottle(i,n),refill:offer(i,200000+i*10000,'10L'),savingPct:47-i}))};
const WASTE=[{id:'i1',name:'Vỏ hộp sữa',sortOrder:1,status:'ACTIVE',unitLabel:'cái',pointsPerUnit:2,note:null},{id:'i2',name:'Thùng carton',sortOrder:2,status:'ACTIVE',unitLabel:'kg',pointsPerUnit:5,note:null}];
import fs from 'node:fs';
const LOG='/tmp/t2shots/api-req.log';
http.createServer((req,res)=>{
  fs.appendFileSync(LOG,`${req.method} ${req.url}\n`);
  const u=req.url.split('?')[0]; res.setHeader('content-type','application/json'); res.setHeader('access-control-allow-origin',req.headers.origin||'*'); res.setHeader('access-control-allow-credentials','true'); res.setHeader('access-control-allow-headers',req.headers['access-control-request-headers']||'content-type,authorization');res.setHeader('access-control-allow-methods','GET,POST,PUT,PATCH,DELETE,OPTIONS');
  if(req.method==='OPTIONS'){res.statusCode=204;return res.end();}
  const send=(c,b)=>{res.statusCode=c;res.end(JSON.stringify(b));};
  if(u==='/api/auth/refresh'&&req.method==='POST')return send(200,{accessToken:'fake-token',refreshToken:'',user:{id:'u1',fullName:'Nguyễn Văn Lan',avatarUrl:null,role:'CUSTOMER',pointsBalance:1250,walletBalance:50000,referralCode:'TUBU123',tierId:null}});
  const mode=(()=>{try{return fs.readFileSync('/tmp/t2shots/mode','utf8').trim()}catch{return 'empty'}})();
  const line=(i,name,vn,price,qty)=>({id:`i${i}`,variationId:`v${i}`,productName:name,variationName:vn,slug:`sp-${i}`,thumbnail:null,unitPrice:price,quantity:qty,stock:9,total:price*qty});
  const LONG='Nước rửa chén sinh học hương sả chanh gừng dành cho gia đình có trẻ nhỏ Fuwa3e can lớn';
  const cartOf=(items)=>({items,couponCode:null,subtotal:items.reduce((a,x)=>a+x.total,0),discount:0,freeship:false,freeshipThreshold:199000,itemCount:items.reduce((a,x)=>a+x.quantity,0)});
  const order=(code,status,items)=>({code,status,subtotal:items.reduce((a,x)=>a+x.total,0),discount:0,shippingFee:0,total:items.reduce((a,x)=>a+x.total,0),paymentMethod:'COD',createdAt:'2026-12-01T03:00:00Z',items:items.map(x=>({productName:x.productName,variationName:x.variationName,unitPrice:x.unitPrice,quantity:x.quantity,total:x.total,thumbnail:null}))});
  if(mode==='error'&&u!=='/api/auth/refresh'&&u!=='/api/config/public'&&!u.startsWith('/api/brands')){return send(500,{message:'Lỗi giả lập'});}
  const many=[line(1,'Gel rửa chén cho máy','500ml',135000,2),line(2,LONG,'Can 3,8L — hương sả chanh gừng bản đặc biệt',245000,1),line(3,'Nước lau sàn','1L',89000,3),line(4,'Refill Nước rửa tay dạng bọt 10L','10L',860000,1)];
  if(u==='/api/cart'&&req.method==='GET')return send(200,cartOf(mode==='one'?[many[0]]:mode==='many'?many:[]));
  if(u.startsWith('/api/orders')&&req.method==='GET')return send(200,{data:mode==='empty'?[]:[order('TB20261201001','DELIVERED',[many[0],many[1]]),order('TB20261203002','SHIPPING',[many[2]]),order('TB20261205003','PENDING_PAYMENT',[many[3]])],meta:{page:1,limit:20,total:mode==='empty'?0:3}});
  if(u==='/api/me/summary')return send(200,{orders:{pending_payment:mode==='empty'?0:1,processing:0,shipping:mode==='empty'?0:1,delivered:mode==='empty'?0:1,closed:0,active:mode==='empty'?0:2},unreadNotifications:mode==='empty'?0:3,activeSubscriptions:0});
  if(u==='/api/me/coupons')return send(200,[]);
  if(u==='/api/me/addresses')return send(200,mode==='empty'?[]:[{id:'a1',recipientName:'Nguyễn Văn Lan',phone:'0900000001',province:'TP. Hồ Chí Minh',district:'',ward:'Phường Bến Nghé',street:'12 Nguyễn Huệ',isDefault:true}]);
  if(u.startsWith('/api/auth/'))return send(401,{message:'unauth'});
  if(u==='/api/catalog/refill-pairs/landing')return send(200,LANDING);
  if(u==='/api/waste/catalogue')return send(200,WASTE);
  if(u==='/api/config/public')return send(200,{waste:{enabled:true,pickup:true},webGuestCartEnabled:true,webGuestCheckoutEnabled:true});
  if(/(list|items|products|categories|banners|campaigns)/.test(u))return send(200,[]);
  send(404,{message:'not found'});
}).listen(3999,()=>console.log('fake api 3999'));
