package com.vigia.preview;
import android.app.Activity;
import android.os.Bundle;
import android.webkit.*;
import android.content.pm.PackageManager;
import android.Manifest;
import android.net.Uri;
import android.content.Intent;
public class MainActivity extends Activity {
 private static final String HOST="vencimientos-app-liart.vercel.app";
 private WebView web;
 private PermissionRequest pending;
 @Override public void onCreate(Bundle state){
  super.onCreate(state);
  web=new WebView(this); setContentView(web);
  web.getSettings().setJavaScriptEnabled(true);
  web.getSettings().setDomStorageEnabled(true);
  web.getSettings().setAllowFileAccess(false);
  web.getSettings().setAllowContentAccess(false);
  web.setWebViewClient(new WebViewClient(){
   @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r){
    Uri u=r.getUrl();
    if("https".equals(u.getScheme()) && HOST.equals(u.getHost())) return false;
    if("https".equals(u.getScheme()) || "mailto".equals(u.getScheme())) {
     try { startActivity(new Intent(Intent.ACTION_VIEW,u)); }catch(Exception e){}
    }
    return true;
   }
  });
  web.setWebChromeClient(new WebChromeClient(){
   @Override public void onPermissionRequest(PermissionRequest r){
    runOnUiThread(()->{
     if(!"https".equals(r.getOrigin().getScheme()) || !HOST.equals(r.getOrigin().getHost()) || !java.util.Arrays.asList(r.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)){r.deny();return;}
     if(checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED) r.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
     else {pending=r;requestPermissions(new String[]{Manifest.permission.CAMERA},9);}
    });
   }
  });
  web.loadUrl("https://"+HOST+"/");
 }
 @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] results){
  super.onRequestPermissionsResult(request,permissions,results);
  if(request==9 && pending!=null){if(results.length>0 && results[0]==PackageManager.PERMISSION_GRANTED) pending.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});else pending.deny();pending=null;}
 }
 @Override public void onBackPressed(){if(web.canGoBack())web.goBack();else super.onBackPressed();}
}