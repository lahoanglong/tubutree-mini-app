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
  if(u==='/api/cart'&&req.method==='GET')return send(200,cartOf(mode==='one'?[many[0]]:mode==='empty'?[]:many));
  if(u.startsWith('/api/orders')&&req.method==='GET')return send(200,{data:mode==='empty'?[]:[order('TB20261201001','DELIVERED',[many[0],many[1]]),order('TB20261203002','SHIPPING',[many[2]]),order('TB20261205003','PENDING_PAYMENT',[many[3]])],meta:{page:1,limit:20,total:mode==='empty'?0:3}});
  if(u==='/api/me/summary')return send(200,{orders:{pending_payment:mode==='empty'?0:1,processing:0,shipping:mode==='empty'?0:1,delivered:mode==='empty'?0:1,closed:0,active:mode==='empty'?0:2},unreadNotifications:mode==='empty'?0:3,activeSubscriptions:0});
  const cartNow=cartOf(mode==='one'?[many[0]]:mode==='empty'||mode==='error'?[]:many);
  const body=()=>new Promise((r)=>{let d='';req.on('data',(c)=>d+=c);req.on('end',()=>{try{r(JSON.parse(d||'{}'))}catch{r({})}})});
  const ADDR={id:'a1',recipient:'Nguyễn Văn Lan',phone:'0900000001',province:'TP. Hồ Chí Minh',district:'',ward:'Phường Bến Nghé',street:'12 Nguyễn Huệ, Tòa nhà Bitexco Financial Tower, tầng 25, phòng 2501',provinceCode:'79',districtCode:'',wardCode:'26734',isDefault:true};
  if(u==='/api/me/addresses'&&req.method==='GET')return send(200,mode==='empty'||mode==='noaddr'?[]:[ADDR,{...ADDR,id:'a2',isDefault:false,recipient:'Trần Thị Bích Ngọc',street:'45/6 Lê Văn Sỹ',ward:'Phường 14'}]);
  if(u==='/api/me')return send(200,{fullName:'Nguyễn Văn Lan',phone:'0900000001',pointsBalance:1250,pointsConvertedBalance:0,walletBalance:50000});
  if(u==='/api/me/loyalty')return send(200,{pointsBalance:mode==='empty'?0:1250,pointsConvertedBalance:0,pointsMarketplaceBalance:0,expiringPoints:mode==='empty'?null:{amount:200,expiresAt:'2027-01-15T00:00:00Z'},pointExpireMonths:12,earnMultiplier:1,pointsTotal:mode==='empty'?0:1250,redeemableTotal:1250,tierPoints:1250,spent12m:3200000,lockedPoints:mode==='many'?300:0,lockedReturnPoints:0,lockedUntil:mode==='many'?'2026-12-20T00:00:00Z':null,redeemablePoints:950,tier:{id:'t1',name:'Thành viên Xanh',multiplier:1,perks:null},tierGrace:null,nextTier:{id:'t2',name:'Thành viên Bạc',minPoints:3000,minSpending:5000000,pointsToGo:1750,spendingToGo:1800000},tiers:[{id:'t1',name:'Thành viên Xanh',minPoints:0,multiplier:1},{id:'t2',name:'Thành viên Bạc',minPoints:3000,multiplier:1.2},{id:'t3',name:'Thành viên Vàng',minPoints:8000,multiplier:1.5}],rates:{earnPct:2,vndPerPoint:50,vndPerPointRedeem:1000,maxRedeemPct:0.2}});
  if(u==='/api/me/wallet')return send(200,{walletBalance:mode==='empty'?0:50000,cashbackPending:mode==='empty'?0:12000,commissionApproved:0,commissionPending:0});
  if(u.startsWith('/api/me/wallet/transactions'))return send(200,{data:mode==='empty'?[]:[{id:'w1',delta:20000,balanceAfter:50000,type:'CASHBACK',reason:'Hoàn tiền đơn TB20261201001',orderId:'o1',createdAt:'2026-12-02T03:00:00Z'},{id:'w2',delta:-15000,balanceAfter:30000,type:'SPEND',reason:null,orderId:'o2',createdAt:'2026-12-04T03:00:00Z'}],meta:{page:1,limit:20,total:mode==='empty'?0:2}});
  if(u==='/api/me/points/transactions')return send(200,mode==='empty'?[]:[{id:'p1',delta:300,reason:'Đơn hàng TB20261201001 đã giao thành công',refType:'ORDER',expiresAt:'2027-12-01T00:00:00Z',createdAt:'2026-12-02T03:00:00Z'},{id:'p2',delta:-100,reason:'Dùng điểm cho đơn TB20261203002',refType:'ORDER',expiresAt:null,createdAt:'2026-12-03T03:00:00Z'},{id:'p3',delta:50,reason:'Điểm danh hằng ngày',refType:'CHECK_IN',expiresAt:'2027-06-01T00:00:00Z',createdAt:'2026-12-05T03:00:00Z'}]);
  if(u==='/api/me/coupons')return send(200,mode==='empty'?[]:[{code:'XANH30',type:'AMOUNT',value:30000,minOrder:199000,maxDiscount:null,endAt:'2026-12-31T16:59:59Z',title:'Giảm 30.000đ cho đơn từ 199.000đ'},{code:'FREESHIP',type:'FREESHIP',value:0,minOrder:150000,maxDiscount:25000,endAt:'2026-12-20T16:59:59Z',title:null}]);
  if(u.startsWith('/api/checkout/shipping-estimate'))return send(200,{fee:25000,feeMin:20000,feeMax:35000,freeshipThreshold:199000,missingForFreeship:Math.max(0,199000-cartNow.subtotal),isEstimate:true,provinceCode:'79',provinceName:'TP. Hồ Chí Minh'});
  if(u==='/api/checkout/coupon-previews'&&req.method==='POST')return send(200,{coupons:[{code:'XANH30',eligible:cartNow.subtotal>=199000,reason:cartNow.subtotal>=199000?undefined:'Đơn chưa đủ tối thiểu',discount:cartNow.subtotal>=199000?30000:0},{code:'FREESHIP',eligible:true,discount:0,freeshipSaving:25000}]});
  if(u==='/api/checkout/quote'&&req.method==='POST'&&mode==='quoteerr')return send(500,{message:'Lỗi báo giá giả lập'});
  if(u==='/api/checkout/quote'&&req.method==='POST'){const ship=cartNow.subtotal>=199000?0:25000;return send(200,{subtotal:cartNow.subtotal,discount:0,couponNotice:null,pointsUsed:0,pointsDiscount:0,shippingFee:ship,total:cartNow.subtotal+ship,pointsEarned:Math.floor(cartNow.subtotal/50),pointsBalance:1250,redeemablePoints:950,pointsMax:Math.min(950,Math.floor(cartNow.subtotal*0.2/1000)),shipments:[{key:'tubu',fulfiller:{kind:'TUBU',name:'Tubu Tree'},itemIds:cartNow.items.map(x=>x.id),subtotal:cartNow.subtotal,discount:0,shippingFee:ship,total:cartNow.subtotal+ship}],blockedPaymentMethods:{}});}
  const variations=(n)=>Array.from({length:n},(_,i)=>({id:`pv${i}`,sku:`SKU-${i}`,name:i%3===0?`Can ${i+1},8L hương sả chanh gừng bản đặc biệt dành cho gia đình đông người`:`${(i+1)*100}ml`,attributes:{'Dung tích':`${(i+1)*100}ml`,'Hương':'Sả chanh gừng bản đặc biệt'},retailPrice:90000+i*15000,salePrice:i%2?80000+i*15000:null,stock:i===2?0:9,imageUrl:null}));
  const pdp=(slug,long)=>({id:'pd-'+slug,slug,brand:'Fuwa3e',name:long?LONG+' — phiên bản gia đình tiết kiệm dùng được cho cả máy rửa chén':'Gel rửa chén',shortDesc:long?'Mô tả ngắn khá dài để thử xuống dòng trên màn hình hẹp, không tràn và không bị cắt mất chữ cuối câu.':'Sạch dầu mỡ',description:'Mô tả sản phẩm demo.',images:[],thumbnail:null,basePrice:long?150000:100000,salePrice:null,certifications:[],sold:120,variations:variations(long?9:1)});
  if(/^\/api\/products\/[^/]+\/reviews/.test(u))return send(200,{items:[],data:[],total:0,average:0,avg:0,count:0,distribution:{1:0,2:0,3:0,4:0,5:0},nextCursor:null,page:1,limit:10,hasMore:false});
  if(/^\/api\/products\/[^/]+\/questions/.test(u))return send(200,{items:[],data:[],total:0,nextCursor:null});
  if(u==='/api/products/pdp-dai')return send(200,pdp('pdp-dai',true));
  if(u==='/api/products/pdp-ngan')return send(200,pdp('pdp-ngan',false));
  if(u.startsWith('/api/auth/'))return send(401,{message:'unauth'});
  if(u==='/api/catalog/refill-pairs/landing')return send(200,LANDING);
  if(u==='/api/waste/catalogue')return send(200,WASTE);
  if(u==='/api/config/public')return send(200,{waste:{enabled:true,pickup:true},webGuestCartEnabled:true,webGuestCheckoutEnabled:true,emailLoginConfigured:true,googleLoginConfigured:true,...(mode==='zalofirst'?{loginZaloFirst:true,phoneLoginConfigured:true}:{})});
  if(/(list|items|products|categories|banners|campaigns)/.test(u))return send(200,[]);
  send(404,{message:'not found'});
}).listen(3999,()=>console.log('fake api 3999'));
