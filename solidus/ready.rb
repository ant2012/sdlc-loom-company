# Shows customers when the missing products of their order will be ready, as agreed in PP-491.
# The connector sends the planned day of each product. What the order says is worked out each time it is looked at,
# because it also changes without news from production: a day passes, or goods arrive.
ActiveRecord::Base.connection.tap do |database|
  next if database.columns('spree_orders').any? { |c| c.name == 'planned_days' }
  database.add_column :spree_orders, :planned_days, :text
  database.schema_cache.clear!
  Spree::Order.reset_column_information
end

module ReadyDay
  # What the factory makes. The others are bought, and nobody knows a day for them.
  MADE = %w[BOX-1 SYR-5].freeze

  # Nothing, if the order does not wait for the factory.
  def ready
    return if completed_at.nil? || canceled?
    waiting = inventory_units.select(&:backordered?).map { |unit| unit.variant.sku }.uniq & MADE
    return if waiting.empty?
    days = JSON.parse(planned_days || '{}').values_at(*waiting)
    return { state: 'not_known', day: nil, says: 'We do not know yet when your order will be ready.' } if days.any?(&:nil?)
    day = days.max
    return { state: 'late', day: nil, says: 'Your order is late. We do not know the new day yet.' } if day < Time.now.utc.to_date.iso8601
    { state: 'planned', day: day, says: "Your order is planned to be ready on #{Date.iso8601(day).strftime('%-d %B %Y')}." }
  end
end
Spree::Order.prepend(ReadyDay)
Spree::Api::Config.order_attributes += [:ready]

module Spree
  module Api
    # Only staff and the connector may use it. It changes nothing else about the order, not even when it was changed last.
    class PlannedDaysController < BaseController
      def update
        authorize! :admin, Order
        days = params.fetch(:days).permit!.to_h
        return head(:unprocessable_entity) unless days.all? { |_, day| day.nil? || day.to_s.match?(/\A\d{4}-\d\d-\d\d\z/) }
        order = Order.find_by!(number: params[:order_id])
        order.update_columns(planned_days: days.to_json)
        render json: { ready: order.ready }
      end
    end
  end
end
Spree::Core::Engine.routes.append { namespace(:api, defaults: { format: 'json' }) { resources(:orders, only: []) { resource :planned_days, only: :update } } }
Rails.application.reload_routes!
