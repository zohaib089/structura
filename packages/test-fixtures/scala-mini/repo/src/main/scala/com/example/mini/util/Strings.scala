package com.example.mini.util

import com.example.mini.model.{User, Role => R, _}

object Strings {
  def greet(user: User): String = "hello " + user.name
}
