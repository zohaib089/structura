#include <stdio.h>
#include <mylib/api.h>
#include <vendored.h>
#include "util.h"
#include "internal.h"
#include "missing.h"
#define CONFIG_HEADER "config.h"
#include CONFIG_HEADER
// #include "commented.h"

int main(void) {
  printf("%d\n", util_add(1, 2) + api_version() + vendored_value() + internal_value());
  return 0;
}
