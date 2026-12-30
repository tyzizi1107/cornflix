import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { BSON } from "mongodb";
import { prepareAnnouncementImages, readAnnouncementRequest, AnnouncementImageError, AnnouncementRequestError, MAX_FILE_BYTES } from "../src/lib/announcement-images.mjs";

const png=await sharp({create:{width:1800,height:900,channels:3,background:"#ab3380"}}).png().toBuffer();
const input={name:"capture.png",data:png.toString("base64")};

test("optimisation d'une image et conservation après sérialisation MongoDB",async()=>{
 const [img]=await prepareAnnouncementImages([input]);
 assert.equal(img.mime,"image/webp");assert.equal(img.width,1600);assert.equal(img.height,800);
 const decoded=BSON.deserialize(BSON.serialize({images:[img]})).images[0];
 const meta=await sharp(decoded.data.value()).metadata();
 assert.equal(meta.format,"webp");assert.equal(meta.width,1600);
 assert.equal(decoded.name,"capture.png");assert.equal(decoded.size,img.size);
});
test("modification : conserver, remplacer et retirer les images, sans effacer sur bascule active",async()=>{
 const first=await prepareAnnouncementImages([input]);
 assert.equal(await prepareAnnouncementImages(undefined,first),undefined);
 assert.deepEqual(await prepareAnnouncementImages([],first),[]);
 const next=await prepareAnnouncementImages([{id:first[0].id},input],first);
 assert.equal(next.length,2);assert.equal(next[0].id,first[0].id);assert.notEqual(next[1].id,first[0].id);
 await assert.rejects(prepareAnnouncementImages([{id:"autre-annonce"}],first),AnnouncementImageError);
 await assert.rejects(prepareAnnouncementImages([{id:first[0].id},{id:first[0].id}],first),AnnouncementImageError);
});
test("refus HTML/SVG, données invalides, formats et limites",async()=>{
 for(const data of ["<svg/>","<html>hello</html>","bad"])await assert.rejects(prepareAnnouncementImages([{data:Buffer.from(data).toString("base64")}]),AnnouncementImageError);
 await assert.rejects(prepareAnnouncementImages(Array(5).fill(input)),AnnouncementImageError);
 await assert.rejects(prepareAnnouncementImages([{data:Buffer.alloc(MAX_FILE_BYTES+1).toString("base64")}]),AnnouncementImageError);
});
test("taille du corps bornée, même sans Content-Length",async()=>{
 const request=new Request("https://example.com",{method:"POST",body:JSON.stringify({images:[input]})});
 assert.equal((await readAnnouncementRequest(request)).images[0].name,"capture.png");
 await assert.rejects(readAnnouncementRequest(new Request("https://example.com",{method:"POST",body:"x".repeat(4*1024*1024+129*1024)})),e=>e instanceof AnnouncementRequestError&&e.status===413);
});
