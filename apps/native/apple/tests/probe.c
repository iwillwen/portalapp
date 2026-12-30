#include "Portal.h"
#include <stdio.h>
#include <stdlib.h>
int main(void){
 char line[16384];
 while(fgets(line,sizeof(line),stdin)){
  char *reply=portal_call(line);
  puts(reply); fflush(stdout); portal_free(reply);
 }
}
