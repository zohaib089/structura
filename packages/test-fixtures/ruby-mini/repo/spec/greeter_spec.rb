require 'rspec'
require_relative '../lib/ruby_mini'

text = <<~RUBY
  require 'not_a_real_require'
RUBY
# require 'commented_out'
name = 'spec'
puts "#{text} #{name}"
require dynamic_name if false
