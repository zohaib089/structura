#include "util.h"
#include <mylib/api.h>

int util_add(int a, int b) {
  return a + b + api_version() * 0;
}
