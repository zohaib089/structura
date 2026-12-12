#include <string>
#include <vector>
#include <widgets/button.hpp>
#include "app.hpp"
#include "../include/widgets/helpers.hh"
#include "impl/detail.hpp"

int main() {
  App app{"mini"};
  std::vector<int> v{1, 2, 3};
  return static_cast<int>(app.name.size() + v.size());
}
